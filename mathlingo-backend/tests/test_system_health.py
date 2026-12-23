"""Здоровье системы: liveness/readiness, request id, раздел «Система», ошибки без подробностей."""
import logging

from app.services import observability
from tests.conftest import authorization_header


def test_healthz_and_readyz(client):
    assert client.get("/healthz").json() == {"status": "ok"}
    r = client.get("/readyz")
    assert r.status_code == 200 and r.json() == {"status": "ready"}  # без подробностей


def test_readyz_not_ready_when_redis_down(client, monkeypatch):
    from app.services import cache

    class Down:
        def ping(self):
            raise ConnectionError("down")

    monkeypatch.setattr(cache, "get_client", lambda: Down())
    r = client.get("/readyz")
    assert r.status_code == 503 and r.json() == {"status": "not_ready"}


def test_request_id_propagated_or_generated(client):
    r = client.get("/healthz", headers={"X-Request-ID": "abc-12345678"})
    assert r.headers["x-request-id"] == "abc-12345678"
    r = client.get("/healthz", headers={"X-Request-ID": "bad id\nwith newline"})
    assert r.headers["x-request-id"] != "bad id\nwith newline" and len(r.headers["x-request-id"]) == 32


def test_system_admin_only_and_contents(client, admin, content_manager_admin, user):
    observability.reset()
    client.get("/healthz")
    client.get("/api/me")  # 401
    assert client.get("/admin/system", headers=authorization_header(content_manager_admin)).status_code == 403
    assert client.get("/admin/system").status_code == 401
    s = client.get("/admin/system", headers=authorization_header(admin)).json()
    names = {c["name"]: c["status"] for c in s["checks"]}
    assert names["database"] == "ok" and names["redis"] == "ok"
    assert names["ai_secrets"] in ("ok", "not_configured") and names["mail"] in ("ok", "degraded", "not_configured")
    assert s["requests"]["total"] >= 2 and s["requests"]["errors_4xx"] >= 1
    assert "SECRET_KEY" not in str(s) and "password" not in str(s).lower()


def test_unhandled_error_returns_request_id_only(client, admin, monkeypatch):
    from app.routes import system as sysmod

    def boom(*a, **k):
        raise RuntimeError("secret detail /etc/passwd")

    monkeypatch.setattr(sysmod, "_migrations", boom)
    from fastapi.testclient import TestClient
    from main import app
    with TestClient(app, raise_server_exceptions=False) as c:
        r = c.get("/admin/system", headers={**authorization_header(admin), "X-Request-ID": "req-err-0001"})
    assert r.status_code == 500
    assert r.json() == {"detail": "Внутренняя ошибка сервера", "request_id": "req-err-0001"}
    assert observability.snapshot()["errors_by_class"].get("RuntimeError", 0) >= 1


def test_json_log_formatter_redacts():
    f = observability.JsonFormatter()
    rec = logging.LogRecord("x", logging.INFO, "f", 1, "Authorization: Bearer abcdefghijklmnop12", None, None)
    rec.request_id = "r1"
    out = f.format(rec)
    assert "abcdefghijklmnop12" not in out and '"request_id": "r1"' in out


def test_readyz_not_ready_when_database_down(client):
    """PostgreSQL недоступен → 503 not_ready, без текста ошибки драйвера."""
    from sqlalchemy.exc import OperationalError

    from app.database import get_db
    from main import app

    class DeadSession:
        def execute(self, *a, **k):
            raise OperationalError("SELECT 1", {}, Exception("connection refused: secret-host:5432"))

        def rollback(self):
            pass

    prev = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = lambda: DeadSession()
    try:
        r = client.get("/readyz")
    finally:
        if prev is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = prev
    assert r.status_code == 503 and r.json() == {"status": "not_ready"}
    assert "secret-host" not in r.text


# ------------------------------------------------------------------ общие метрики (Redis)
def test_metrics_are_shared_between_processes(client):
    """Запись «другого процесса» (тот же Redis) попадает в общую сводку."""
    import time as _t
    from app.services import cache
    observability.reset()
    observability.record("/api/x", 200, 30)       # этот процесс: корзина ≤50 мс
    observability.record("/api/x", 503, 700)      # ≤1000 мс, 5xx
    other = f"{observability.REQ_KEY}{int(_t.time() // 60)}"
    cache.get_client().hincrby(other, "n", 2)      # «второй процесс»
    cache.get_client().hincrby(other, "h1", 2)     # ≤10 мс
    cache.get_client().hincrby(other, "s4", 1)
    s = observability.snapshot()
    assert s["source"] == "shared" and s["approximate"] is True
    assert s["total"] == 4 and s["errors_5xx"] == 1 and s["errors_4xx"] == 1
    assert s["p50_ms"] == 10 and s["p95_ms"] == 1000   # верхние границы корзин


def test_metrics_fall_back_to_process_when_redis_down(monkeypatch):
    observability.reset()

    def down():
        raise ConnectionError("redis down")
    monkeypatch.setattr(observability, "_redis", down)
    observability.record("/api/y", 200, 12)
    observability.record_error(ValueError("user@example.com secret"), "/api/y")
    s = observability.snapshot()
    assert s["source"] == "process" and s["total"] == 1 and s["p50_ms"] == 12
    assert s["errors_by_class"] == {"ValueError": 1}
    assert "user@example.com" not in str(s) and s["recent_errors"][0]["path"] == "/api/y"


def test_recent_errors_have_no_message_text(client, admin, monkeypatch):
    from app.routes import system as sysmod
    observability.reset()

    def boom(*a, **k):
        raise RuntimeError("token=abc123 /etc/passwd")
    monkeypatch.setattr(sysmod, "_migrations", boom)
    from fastapi.testclient import TestClient
    from main import app
    with TestClient(app, raise_server_exceptions=False) as c:
        c.get("/admin/system", headers={**authorization_header(admin), "X-Request-ID": "req-err-0002"})
    recent = observability.snapshot()["recent_errors"]
    assert recent[0] == {"ts": recent[0]["ts"], "class": "RuntimeError", "path": "/admin/system", "request_id": "req-err-0002"}
    assert "abc123" not in str(recent)


def test_histogram_percentile_edges():
    h = [0] * (len(observability.LAT_BOUNDS_MS) + 1)
    assert observability._hist_pct(h, 0.5) is None
    h[-1] = 1
    assert observability._hist_pct(h, 0.95) == -1  # «больше 10 с» — не выдумываем число


def test_system_ai_tokens_and_cost_are_real_records_only(client, admin, db):
    from decimal import Decimal
    from app.models import AIRequestLog
    db.add_all([
        AIRequestLog(purpose="assistant_hint", status="ok", input_tokens=100, output_tokens=20,
                     cost=Decimal("0.0100"), currency="USD", cost_known=True),
        AIRequestLog(purpose="assistant_hint", status="ok", input_tokens=50, output_tokens=5, cost_known=False),
        AIRequestLog(purpose="assistant_hint", status="ok", input_tokens=9999, output_tokens=9999,
                     cost=Decimal("9"), currency="USD", cost_known=True, is_test=True),  # тестовый адаптер
    ])
    db.commit()
    ai = client.get("/admin/system", headers=authorization_header(admin)).json()["ai"]
    assert ai["last_24h_ok"] == 2 and ai["last_24h_input_tokens"] == 150 and ai["last_24h_output_tokens"] == 25
    assert ai["last_24h_cost"] == [{"currency": "USD", "amount": ai["last_24h_cost"][0]["amount"]}]
    assert Decimal(ai["last_24h_cost"][0]["amount"]) == Decimal("0.01")
    assert ai["last_24h_cost_unknown"] == 1
