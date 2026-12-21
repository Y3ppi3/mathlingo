"""
Наблюдаемость без внешних систем (docs/SYSTEM_HEALTH.md):

* request id: входящий X-Request-ID (если корректный) или новый; попадает в
  ответ, в каждую строку лога и в журнал AI-запросов;
* структурированные логи: LOG_FORMAT=json — одна JSON-строка на запись;
* агрегаты запросов за скользящее окно 15 мин — общие для всех процессов:
  поминутные корзины в Redis (hash metrics:req:<минута>, TTL 20 мин): число,
  4xx/5xx, гистограмма задержек с фиксированными границами (LAT_BOUNDS_MS) — общая
  и по шаблону пути (без параметров, без query, без тел). p50/p95 — по гистограмме,
  то есть ПРИБЛИЖЁННО: «не больше верхней границы корзины»;
* необработанные ошибки: счётчики по классу исключения (поминутно, TTL 24 ч) и
  последние 20 ошибок — только класс, шаблон пути, request id и время, без текста;
* если Redis недоступен — те же агрегаты в памяти процесса (source = "process").

Prometheus/Grafana сознательно не добавлены (см. документ).
"""
from __future__ import annotations

import contextvars
import json
import logging
import re
import threading
import time
import uuid
from collections import Counter, deque
from typing import Deque, Dict, List, Optional, Tuple

from anyio import CapacityLimiter

request_id_var: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("request_id", default=None)
_VALID_RID = re.compile(r"^[A-Za-z0-9\-_.]{8,64}$")
WINDOW_S = 15 * 60
MAX_SAMPLES = 20000
STARTED_AT = time.time()

_lock = threading.Lock()
_samples: Deque[Tuple[float, str, int, float]] = deque(maxlen=MAX_SAMPLES)
_errors: Counter = Counter()


class RequestIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_var.get() or "-"
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        from app.ai.redact import redact
        out = {"ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S"), "level": record.levelname, "logger": record.name,
               "request_id": getattr(record, "request_id", "-"), "msg": redact(record.getMessage())}
        if record.exc_info:
            out["exc_type"] = record.exc_info[0].__name__ if record.exc_info[0] else None
            out["exc"] = redact(self.formatException(record.exc_info))[:4000]
        return json.dumps(out, ensure_ascii=False)


def configure_logging(fmt: str) -> None:
    root = logging.getLogger()
    for h in root.handlers:
        h.addFilter(RequestIdFilter())
        if fmt == "json":
            h.setFormatter(JsonFormatter())
        else:
            h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s [%(request_id)s] %(message)s"))


def new_request_id(incoming: Optional[str]) -> str:
    return incoming if incoming and _VALID_RID.fullmatch(incoming) else uuid.uuid4().hex


def route_template(request) -> str:
    route = request.scope.get("route")
    path = getattr(route, "path", None)
    if path:
        return path
    # Без шаблона (404, статика): числа заменяем, чтобы не плодить ключи.
    return re.sub(r"/\d+", "/{id}", request.url.path)[:120]


LAT_BOUNDS_MS = (5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000)  # + «больше 10 с»
REQ_KEY = "metrics:req:"
ERR_KEY = "metrics:err:"
RECENT_ERRORS_KEY = "metrics:recent_errors"
_REQ_TTL_S = WINDOW_S + 300
_ERR_TTL_S = 24 * 3600


def _bucket(duration_ms: float) -> int:
    for i, b in enumerate(LAT_BOUNDS_MS):
        if duration_ms <= b:
            return i
    return len(LAT_BOUNDS_MS)


def _redis():
    from app.services import cache
    return cache.get_client()


# Отдельно от CSRF-проверок: иначе при зависшем Redis метрика /healthz ждала бы
# в очереди за каждым изменяющим запросом.
LIMITER = CapacityLimiter(10)

# После сбоя метрики RETRY_REDIS_S секунд пишутся в память процесса, не трогая
# Redis: иначе при зависшем Redis каждый запрос ждал бы таймаут ради метрики.
RETRY_REDIS_S = 10.0
_skip_redis_until = 0.0


def _redis_for_write():
    if time.monotonic() < _skip_redis_until:
        raise ConnectionError("Redis недавно не отвечал")
    return _redis()


def _redis_failed() -> None:
    global _skip_redis_until
    if time.monotonic() >= _skip_redis_until:  # пропущенная запись срок не продлевает
        _skip_redis_until = time.monotonic() + RETRY_REDIS_S


def record(path: str, status: int, duration_ms: float) -> None:
    """Учесть запрос. Не бросает: сбой Redis — запись в память процесса."""
    minute = int(time.time() // 60)
    b = _bucket(duration_ms)
    try:
        key = f"{REQ_KEY}{minute}"
        p = _redis_for_write().pipeline(transaction=False)
        p.hincrby(key, "n", 1)
        p.hincrby(key, f"h{b}", 1)
        if status >= 500:
            p.hincrby(key, "s5", 1)
        elif status >= 400:
            p.hincrby(key, "s4", 1)
        p.hincrby(key, f"p|{path}|{b}", 1)
        p.expire(key, _REQ_TTL_S)
        p.execute()
    except Exception:
        _redis_failed()
        with _lock:
            _samples.append((time.time(), path, status, duration_ms))


def record_error(exc: BaseException, path: Optional[str] = None) -> None:
    cls = type(exc).__name__
    entry = json.dumps({"ts": int(time.time()), "class": cls, "path": (path or "")[:120],
                        "request_id": request_id_var.get()})
    try:
        key = f"{ERR_KEY}{int(time.time() // 60)}"
        p = _redis_for_write().pipeline(transaction=False)
        p.hincrby(key, cls, 1)
        p.expire(key, _ERR_TTL_S)
        p.lpush(RECENT_ERRORS_KEY, entry)
        p.ltrim(RECENT_ERRORS_KEY, 0, 19)
        p.execute()
    except Exception:
        _redis_failed()
        with _lock:
            _errors[cls] += 1
            _recent_local.appendleft(json.loads(entry))


_recent_local: Deque[dict] = deque(maxlen=20)


def _pct(values: List[float], p: float) -> Optional[int]:
    if not values:
        return None
    s = sorted(values)
    return int(s[min(len(s) - 1, int(round(p * (len(s) - 1))))])


def _hist_pct(hist: List[int], p: float) -> Optional[int]:
    """Верхняя граница корзины, в которую попадает перцентиль; None — нет данных,
    -1 — перцентиль в корзине «больше последней границы»."""
    total = sum(hist)
    if not total:
        return None
    need = p * total
    acc = 0
    for i, c in enumerate(hist):
        acc += c
        if acc >= need:
            return LAT_BOUNDS_MS[i] if i < len(LAT_BOUNDS_MS) else -1
    return -1


def _shared_snapshot(now: float) -> dict:
    r = _redis()
    first = int((now - WINDOW_S) // 60) + 1
    last = int(now // 60)
    p = r.pipeline(transaction=False)
    for m in range(first, last + 1):
        p.hgetall(f"{REQ_KEY}{m}")
    req_rows = p.execute()
    p = r.pipeline(transaction=False)
    for m in range(int((now - _ERR_TTL_S) // 60) + 1, last + 1, 1):
        p.hgetall(f"{ERR_KEY}{m}")
    err_rows = p.execute()
    recent = [json.loads(x) for x in (r.lrange(RECENT_ERRORS_KEY, 0, 19) or [])]

    nb = len(LAT_BOUNDS_MS) + 1
    hist = [0] * nb
    total = s5 = s4 = 0
    paths: Dict[str, List[int]] = {}
    for row in req_rows:
        for k, v in (row or {}).items():
            v = int(v)
            if k == "n":
                total += v
            elif k == "s5":
                s5 += v
            elif k == "s4":
                s4 += v
            elif k.startswith("h"):
                hist[int(k[1:])] += v
            elif k.startswith("p|"):
                path = k[2:k.rindex("|")]
                paths.setdefault(path, [0] * nb)[int(k[k.rindex("|") + 1:])] += v
    errors: Counter = Counter()
    for row in err_rows:
        for k, v in (row or {}).items():
            errors[k] += int(v)
    slowest = sorted(({"path": pth, "p95_ms": _hist_pct(h, 0.95), "count": sum(h)}
                      for pth, h in paths.items() if sum(h) >= 3),
                     key=lambda x: -(x["p95_ms"] if x["p95_ms"] != -1 else 10 ** 9))[:8]
    return {"window_s": WINDOW_S, "total": total, "errors_5xx": s5, "errors_4xx": s4,
            "p50_ms": _hist_pct(hist, 0.5), "p95_ms": _hist_pct(hist, 0.95), "slowest": slowest,
            "errors_by_class": dict(errors), "recent_errors": recent, "source": "shared", "approximate": True,
            "latency_bounds_ms": list(LAT_BOUNDS_MS)}


def _local_snapshot(now: float) -> dict:
    cutoff = now - WINDOW_S
    with _lock:
        rows = [s for s in _samples if s[0] >= cutoff]
        errors = dict(_errors)
        recent = list(_recent_local)
    by_path: Dict[str, List[float]] = {}
    for _, p, _, d in rows:
        by_path.setdefault(p, []).append(d)
    slowest = sorted(({"path": p, "p95_ms": _pct(v, 0.95), "count": len(v)} for p, v in by_path.items() if len(v) >= 3),
                     key=lambda x: -(x["p95_ms"] or 0))[:8]
    durations = [d for *_, d in rows]
    return {"window_s": WINDOW_S, "total": len(rows), "errors_5xx": sum(1 for r in rows if r[2] >= 500),
            "errors_4xx": sum(1 for r in rows if 400 <= r[2] < 500), "p50_ms": _pct(durations, 0.5),
            "p95_ms": _pct(durations, 0.95), "slowest": slowest, "errors_by_class": errors,
            "recent_errors": recent, "source": "process", "approximate": False, "latency_bounds_ms": list(LAT_BOUNDS_MS)}


def snapshot() -> dict:
    """Агрегаты за окно. source: shared — все процессы (Redis); process — только этот
    процесс (Redis недоступен, либо часть записей пришлась на период его недоступности)."""
    now = time.time()
    try:
        snap = _shared_snapshot(now)
    except Exception:
        return _local_snapshot(now)
    with _lock:
        has_local = any(s[0] >= now - WINDOW_S for s in _samples)
    if has_local:
        snap["partial"] = True  # часть запросов этого процесса не дошла до Redis
    return snap


def reset() -> None:
    global _skip_redis_until
    _skip_redis_until = 0.0
    with _lock:
        _samples.clear()
        _errors.clear()
        _recent_local.clear()
    try:
        r = _redis()
        for k in r.scan_iter("metrics:*"):
            r.delete(k)
    except Exception:
        pass
