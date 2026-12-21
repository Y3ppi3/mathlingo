"""Поведение при зависшем Redis: соединение принимается, но ответа нет.

Найдено на изолированном стенде (kill -STOP): синхронные обращения к Redis из
async-мидлварей замораживали цикл событий — 20 параллельных /healthz отвечали
до 75 секунд.
"""
import inspect
import socket
import time
from concurrent.futures import ThreadPoolExecutor

import fakeredis
import pytest
import redis
from anyio import CapacityLimiter

import main
from app.auth import create_access_token
from app.services import cache, observability, password_reset, rate_limit

SLOW_S = 0.5


def _timed(call):
    started = time.monotonic()
    result = call()
    return result, time.monotonic() - started


@pytest.fixture
def silent_server():
    """TCP-сокет, который принимает соединения (ядро) и никогда не отвечает."""
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(8)
    yield server.getsockname()[1]
    server.close()


def test_client_gives_up_on_a_silent_server(silent_server, monkeypatch):
    monkeypatch.setenv("REDIS_URL", f"redis://127.0.0.1:{silent_server}/0")
    monkeypatch.setenv("REDIS_TIMEOUT_S", "0.3")
    monkeypatch.setattr(cache, "_client", None)

    def ping():
        with pytest.raises(redis.exceptions.TimeoutError):
            cache.get_client().ping()

    _, elapsed = _timed(ping)
    assert elapsed < 2


def test_slow_metrics_write_does_not_serialize_requests(client, monkeypatch):
    def slow():
        time.sleep(SLOW_S)
        raise redis.exceptions.TimeoutError("hung")

    monkeypatch.setattr(observability, "_redis", slow)
    # без паузы после сбоя: иначе она сама скрыла бы запись прямо на цикле событий
    monkeypatch.setattr(observability, "RETRY_REDIS_S", 0.0)
    with ThreadPoolExecutor(8) as pool:
        responses, elapsed = _timed(lambda: list(pool.map(lambda _: client.get("/healthz"), range(8))))

    assert [r.status_code for r in responses] == [200] * 8
    assert elapsed < SLOW_S * 4  # по очереди было бы 8 × SLOW_S


def test_slow_csrf_lookup_does_not_block_other_requests(client, user, monkeypatch):
    # Все потоки проверки CSRF заняты: метрики /healthz не должны ждать их.
    monkeypatch.setattr(cache, "_off_loop_limiter", CapacityLimiter(1))
    class SlowCsrf(fakeredis.FakeRedis):
        def get(self, name):
            if str(name).startswith("csrf:"):
                time.sleep(SLOW_S * 3)
            return super().get(name)

    cache._client = SlowCsrf(decode_responses=True)
    client.cookies.set("token", create_access_token({"sub": user.email}))
    with ThreadPoolExecutor(2) as pool:
        put = pool.submit(client.put, "/api/me/update", json={"username": "x"},
                          headers={"X-CSRF-Token": "forged"})
        time.sleep(SLOW_S / 2)  # PUT уже внутри проверки CSRF
        health, elapsed = _timed(lambda: client.get("/healthz"))
        assert health.status_code == 200
        assert elapsed < SLOW_S
        assert put.result().status_code == 403


def test_metrics_skip_redis_for_a_while_after_a_failure(monkeypatch):
    observability.reset()
    calls = []

    def down():
        calls.append(1)
        raise redis.exceptions.ConnectionError("down")

    monkeypatch.setattr(observability, "_redis", down)
    observability.record("/api/a", 200, 5)
    observability.record("/api/b", 200, 5)
    observability.record_error(ValueError("x"), "/api/b")

    assert len(calls) == 1
    monkeypatch.undo()
    observability.reset()


@pytest.mark.parametrize("stored", [1, 10_000])
def test_rate_limit_key_that_lost_its_expiry_gets_it_back(client, stored):
    # INCR выполнился, а EXPIRE потерялся (таймаут, перезапуск) — без срока ключ
    # копил бы попытки и однажды заблокировал аккаунт навсегда.
    limit = rate_limit.LOGIN_PER_ACCOUNT
    key = f"{rate_limit.PREFIX}{limit.scope}:a@b.c"
    cache.get_client().set(key, stored)

    class Request:
        headers: dict = {}
        client = None

        class url:
            path = "/api/login/"

    try:
        rate_limit.check(Request(), [(limit, "a@b.c")])
    except Exception:
        pass
    assert 0 < cache.get_client().ttl(key) <= limit.window_seconds


def test_password_reset_counter_that_lost_its_expiry_gets_it_back(client):
    key = password_reset._rate_limit_key("a@b.c")
    cache.get_client().set(key, 100)

    assert password_reset._is_rate_limited("a@b.c")
    assert 0 < cache.get_client().ttl(key) <= password_reset.RATE_LIMIT_WINDOW


def test_healthz_does_not_wait_for_a_worker_thread():
    # Обработчики входа при зависшем Redis занимают весь пул потоков; проверка
    # живости без ввода-вывода не должна стоять в той же очереди.
    assert inspect.iscoroutinefunction(main.healthz)
