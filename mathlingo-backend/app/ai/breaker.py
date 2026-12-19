"""
Circuit breaker по модели. Состояние — в Redis (общее для процессов);
если Redis недоступен — в памяти процесса. После N ошибок подряд модель
пропускается на время cooldown; затем одна пробная попытка (half-open).
Считаются только ошибки провайдера (5xx, таймаут, недоступность, 429),
но не ошибки конфигурации и не отказ бюджета.
"""
from __future__ import annotations

import threading
import time
from typing import Dict, Tuple

from app.services import cache

_local: Dict[str, Tuple[int, float]] = {}
_lock = threading.Lock()
PREFIX = "ai:breaker:"


def _get(key: str) -> Tuple[int, float]:
    try:
        v = cache.get_json(PREFIX + key)
        if isinstance(v, dict):
            return int(v.get("f", 0)), float(v.get("u", 0))
        return 0, 0.0
    except Exception:
        with _lock:
            return _local.get(key, (0, 0.0))


def _set(key: str, failures: int, open_until: float, ttl: int) -> None:
    try:
        cache.set_json(PREFIX + key, {"f": failures, "u": open_until}, ttl=max(ttl, 60))
    except Exception:
        with _lock:
            _local[key] = (failures, open_until)


def is_open(key: str) -> bool:
    _, until = _get(key)
    return until > time.time()


def state(key: str) -> dict:
    f, until = _get(key)
    now = time.time()
    return {"failures": f, "open": until > now, "retry_in_s": max(0, int(until - now))}


def record_success(key: str) -> None:
    f, until = _get(key)
    if f or until:
        try:
            cache.delete(PREFIX + key)
        except Exception:
            pass
        with _lock:
            _local.pop(key, None)


def record_failure(key: str, threshold: int, cooldown_s: int) -> None:
    f, _ = _get(key)
    f += 1
    until = time.time() + cooldown_s if f >= threshold else 0.0
    _set(key, f, until, cooldown_s * 4)


def reset(key: str) -> None:
    record_success(key)
