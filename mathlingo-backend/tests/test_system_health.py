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
