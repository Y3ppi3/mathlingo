# app/services/cache.py
"""
Тонкая обёртка над Redis (R4) — единственное место в проекте, которое
знает про redis-py. Роуты и CSRF-мидлварь (main.py) работают через эти
функции, а не создают клиент сами.

get_client() лениво создаёт клиент и кэширует его на уровне модуля;
tests/conftest.py подменяет _client на fakeredis перед каждым тестом
(параллельно тому, как get_db подменяется на тестовую SQLite-сессию) —
это позволяет тестам не зависеть от реального Redis.
"""
import json
import os
from functools import partial
from typing import Any, Callable, Optional, TypeVar

import redis
from anyio import CapacityLimiter, to_thread

_client: Optional[redis.Redis] = None
DEFAULT_TIMEOUT_S = 2.0
# Свой лимит, а не общий пул потоков: тот равен числу соединений к БД, и при
# зависшем Redis его занимают обработчики, ждущие ответа.
_off_loop_limiter = CapacityLimiter(20)
T = TypeVar("T")


def _timeout_s() -> float:
    try:
        value = float(os.getenv("REDIS_TIMEOUT_S", ""))
    except ValueError:
        return DEFAULT_TIMEOUT_S
    return value if value > 0 else DEFAULT_TIMEOUT_S


def get_client() -> redis.Redis:
    global _client
    if _client is None:
        redis_url = os.getenv("REDIS_URL", "redis://localhost:6379/0")
        timeout = _timeout_s()
        _client = redis.from_url(redis_url, decode_responses=True,
                                 socket_timeout=timeout, socket_connect_timeout=timeout)
    return _client


async def run_off_loop(func: Callable[..., T], *args: Any, limiter: Optional[CapacityLimiter] = None) -> T:
    """Синхронное обращение к Redis из async-кода — в потоке. Вызов прямо на
    цикле событий при зависшем Redis останавливает все запросы процесса."""
    return await to_thread.run_sync(partial(func, *args), limiter=limiter or _off_loop_limiter)


def get_json(key: str) -> Optional[Any]:
    raw = get_client().get(key)
    if raw is None:
        return None
    return json.loads(raw)


def set_json(key: str, value: Any, ttl: Optional[int] = None) -> None:
    get_client().set(key, json.dumps(value), ex=ttl)


def delete(key: str) -> None:
    get_client().delete(key)


def delete_prefix(prefix: str) -> None:
    client = get_client()
    keys = list(client.scan_iter(f"{prefix}*"))
    if keys:
        client.delete(*keys)
