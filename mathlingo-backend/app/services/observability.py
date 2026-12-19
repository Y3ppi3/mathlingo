"""
Наблюдаемость без внешних систем (docs/SYSTEM_HEALTH.md):

* request id: входящий X-Request-ID (если корректный) или новый; попадает в
  ответ, в каждую строку лога и в журнал AI-запросов;
* структурированные логи: LOG_FORMAT=json — одна JSON-строка на запись;
* агрегаты запросов в памяти процесса за скользящее окно: число, 4xx/5xx,
  p50/p95 по шаблону пути (без параметров, без query, без тел);
* счётчики необработанных ошибок по классу исключения.

Это сведения одного процесса: при нескольких воркерах каждый видит своё.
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


def record(path: str, status: int, duration_ms: float) -> None:
    with _lock:
        _samples.append((time.time(), path, status, duration_ms))


def record_error(exc: BaseException) -> None:
    with _lock:
        _errors[type(exc).__name__] += 1


def _pct(values: List[float], p: float) -> Optional[int]:
    if not values:
        return None
    s = sorted(values)
    return int(s[min(len(s) - 1, int(round(p * (len(s) - 1))))])


def snapshot() -> dict:
    cutoff = time.time() - WINDOW_S
    with _lock:
        rows = [s for s in _samples if s[0] >= cutoff]
        errors = dict(_errors)
    by_path: Dict[str, List[float]] = {}
    for _, p, _, d in rows:
        by_path.setdefault(p, []).append(d)
    slowest = sorted(({"path": p, "p95_ms": _pct(v, 0.95), "count": len(v)} for p, v in by_path.items() if len(v) >= 3),
                     key=lambda x: -(x["p95_ms"] or 0))[:8]
    durations = [d for *_, d in rows]
    return {"window_s": WINDOW_S, "total": len(rows), "errors_5xx": sum(1 for r in rows if r[2] >= 500),
            "errors_4xx": sum(1 for r in rows if 400 <= r[2] < 500), "p50_ms": _pct(durations, 0.5),
            "p95_ms": _pct(durations, 0.95), "slowest": slowest, "errors_by_class": errors}


def reset() -> None:
    with _lock:
        _samples.clear()
        _errors.clear()
