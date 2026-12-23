"""
Админский API AI Gateway: секреты (не возвращаются, шифруются, не логируются),
RBAC, CSRF, SSRF-проверки адресов, реестр моделей, маршруты, тест модели.
Реальных запросов нет: провайдер — MockTransport или mock-адаптер.
"""
import base64
import json

import httpx
import pytest

from app.ai.gateway import Gateway, get_gateway
from app.auth import create_admin_token
from app.models import AIConnection, AIRequestLog, AuditLog
from main import app
from tests.conftest import authorization_header

KEY = base64.b64encode(b"k" * 32).decode()
SECRET = "sk-live-THIS-MUST-NEVER-LEAK-1234"  # gitleaks:allow (заведомо фиктивный ключ)


def oai(text="ok"):
    return {"model": "m", "choices": [{"message": {"content": text}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 3, "completion_tokens": 2}}


class Provider:
    def __init__(self):
        self.requests = []
        self.status = 200

    def __call__(self, r: httpx.Request):
        self.requests.append(r)
        if r.url.path.endswith("/models"):
            return httpx.Response(self.status, json={"object": "list", "data": [{"id": "gpt-a"}, {"id": "gpt-b"}]})
        return httpx.Response(self.status, json=oai("Ответ модели") if self.status == 200 else {"error": SECRET})


@pytest.fixture
def provider(client, monkeypatch):
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v1:{KEY}")
    p = Provider()
    app.dependency_overrides[get_gateway] = lambda: Gateway(
        transport=httpx.MockTransport(p), resolver=lambda h, port: ["93.184.216.34"], sleep=lambda s: None)
    from app.ai import breaker
    breaker._local.clear()
    return p


def h(a):
    return authorization_header(a)


def create_conn(client, admin, **kw):
    body = {"provider": "openai", "name": "OpenAI основной", "secrets": {"api_key": SECRET}, **kw}
    return client.post("/admin/ai/connections", json=body, headers=h(admin))


def test_secret_never_returned_and_encrypted_at_rest(client, admin, provider, db):
    r = create_conn(client, admin)
    assert r.status_code == 201, r.text
    assert SECRET not in r.text
    out = r.json()
    assert out["secrets"]["api_key"] == {"has_secret": True, "hint": "…1234", "key_version": "v1"}
    listed = client.get("/admin/ai/connections", headers=h(admin))
    assert SECRET not in listed.text and listed.json()[0]["secrets"]["api_key"]["has_secret"]
    row = db.query(AIConnection).one()
    assert SECRET not in json.dumps(row.secrets) and row.secrets["api_key"].startswith("v1:")
    # Аудит не содержит тела запроса.
    assert all(SECRET not in (a.path or "") for a in db.query(AuditLog).all())


def test_secret_refused_without_encryption_key(client, admin, provider, monkeypatch, db):
    monkeypatch.delenv("AI_SECRETS_KEYS")
    r = create_conn(client, admin)
    assert r.status_code == 409
    assert SECRET not in r.text
    assert db.query(AIConnection).count() == 0
    assert client.get("/admin/ai/catalog", headers=h(admin)).json()["secrets"]["configured"] is False


def test_patch_keeps_secret_when_blank_and_replaces_when_given(client, admin, provider, db):
    cid = create_conn(client, admin).json()["id"]
    r = client.patch(f"/admin/ai/connections/{cid}", json={"name": "Новое имя", "secrets": {"api_key": ""}}, headers=h(admin))
    assert r.json()["secrets"]["api_key"]["hint"] == "…1234"
    r = client.patch(f"/admin/ai/connections/{cid}", json={"secrets": {"api_key": "sk-new-key-abcdefgh9999"}}, headers=h(admin))  # gitleaks:allow
    assert r.json()["secrets"]["api_key"]["hint"] == "…9999"
    r = client.patch(f"/admin/ai/connections/{cid}", json={"clear_secrets": ["api_key"]}, headers=h(admin))
    assert r.json()["secrets"]["api_key"]["has_secret"] is False


def test_archive_wipes_secrets(client, admin, provider, db):
    cid = create_conn(client, admin).json()["id"]
    r = client.post(f"/admin/ai/connections/{cid}/archive", headers=h(admin))
    assert r.json()["status"] == "archived"
    db.expire_all()
    assert db.get(AIConnection, cid).secrets == {}


def test_fixed_base_url_cannot_be_overridden(client, admin, provider):
    r = create_conn(client, admin, params={"base_url": "http://169.254.169.254/"})
    assert r.status_code == 422


@pytest.mark.parametrize("url", ["http://169.254.169.254/latest", "http://127.0.0.1:6379/", "http://localhost:5432",
                                 "https://internal.corp/v1", "file:///etc/passwd", "gopher://x"])
def test_ssrf_custom_urls_rejected(client, admin, provider, monkeypatch, url):
    monkeypatch.delenv("AI_LOCAL_ENDPOINTS", raising=False)
    monkeypatch.delenv("AI_ALLOWED_CUSTOM_HOSTS", raising=False)
    for prov in ("ollama", "openai_compatible"):
        r = client.post("/admin/ai/connections", json={"provider": prov, "name": "x", "params": {"base_url": url}},
                        headers=h(admin))
        assert r.status_code == 422, (prov, url)


def test_local_endpoint_allowed_only_from_allowlist(client, admin, provider, monkeypatch):
    monkeypatch.setenv("AI_LOCAL_ENDPOINTS", "localhost:11434")
    ok = client.post("/admin/ai/connections", json={"provider": "ollama", "name": "Ollama",
                                                    "params": {"base_url": "http://localhost:11434/v1"}}, headers=h(admin))
    assert ok.status_code == 201
    bad = client.post("/admin/ai/connections", json={"provider": "ollama", "name": "Redis",
                                                     "params": {"base_url": "http://localhost:6379/v1"}}, headers=h(admin))
    assert bad.status_code == 422


@pytest.mark.parametrize("role_fixture", ["content_manager_admin", "teacher_admin"])
def test_rbac_only_superadmin_manages_ai(client, provider, request, role_fixture):
    other = request.getfixturevalue(role_fixture)
    assert create_conn(client, other).status_code == 403
    assert client.get("/admin/ai/connections", headers=h(other)).status_code == 403
    assert client.put("/admin/ai/routes/hint", json={"enabled": False}, headers=h(other)).status_code == 403
    assert client.put("/admin/ai/settings/limits", json={"max_concurrency": 2}, headers=h(other)).status_code == 403
    assert client.get("/admin/ai/logs", headers=h(other)).status_code == 403


def test_student_and_anonymous_denied(client, user, provider):
    from app.auth import create_access_token
    assert client.get("/admin/ai/catalog").status_code == 401
    tok = create_access_token({"sub": user.email})
    assert client.get("/admin/ai/catalog", headers={"Authorization": f"Bearer {tok}"}).status_code in (401, 403)


def test_cookie_session_requires_csrf(client, admin, provider):
    client.cookies.set("admin_token", create_admin_token(admin))
    r = client.post("/admin/ai/connections", json={"provider": "openai", "name": "x", "secrets": {"api_key": SECRET}})
    assert r.status_code == 403
    csrf = client.get("/admin/me").headers.get("x-csrf-token")
    r = client.post("/admin/ai/connections", json={"provider": "openai", "name": "x", "secrets": {"api_key": SECRET}},
                    headers={"X-CSRF-Token": csrf})
    assert r.status_code == 201, r.text
    client.cookies.clear()


def test_connection_test_and_remote_models_without_leak(client, admin, provider):
    cid = create_conn(client, admin).json()["id"]
    r = client.post(f"/admin/ai/connections/{cid}/test", headers=h(admin))
    assert r.json()["ok"] is True
    sent = provider.requests[-1]
    assert sent.headers["authorization"] == f"Bearer {SECRET}" and sent.url.path == "/v1/models"
    assert [m["id"] for m in client.get(f"/admin/ai/connections/{cid}/remote-models", headers=h(admin)).json()] == ["gpt-a", "gpt-b"]
    provider.status = 401
    r = client.post(f"/admin/ai/connections/{cid}/test", headers=h(admin))
    assert r.json()["ok"] is False and r.json()["message"].startswith("auth")
    assert SECRET not in r.text
    r = client.get(f"/admin/ai/connections/{cid}/remote-models", headers=h(admin))
    assert r.status_code == 502 and SECRET not in r.text


def register_model(client, admin, cid, model_id="gpt-a", **kw):
    return client.post("/admin/ai/models", json={"connection_id": cid, "model_id": model_id, **kw}, headers=h(admin))


def test_model_registry_unknown_stays_unknown(client, admin, provider):
    cid = create_conn(client, admin).json()["id"]
    m = register_model(client, admin, cid).json()
    assert m["context_window"] is None and m["input_price_per_mtok"] is None and m["price_known"] is False
    assert register_model(client, admin, cid).status_code == 409
    assert register_model(client, admin, cid, "x", input_price_per_mtok="1.5").status_code == 422  # без валюты
    r = client.patch(f"/admin/ai/models/{m['id']}", json={"input_price_per_mtok": "0.5", "output_price_per_mtok": "1.5",
                                                         "currency": "USD", "price_date": "2026-12-19",
                                                         "price_source": "страница цен провайдера"}, headers=h(admin))
    assert r.json()["price_known"] is True
    r = client.patch(f"/admin/ai/models/{m['id']}", json={"clear": ["input_price_per_mtok"]}, headers=h(admin))
    assert r.json()["price_known"] is False


def test_routes_validation_and_test_model(client, admin, provider, db):
    cid = create_conn(client, admin).json()["id"]
    mid = register_model(client, admin, cid).json()["id"]
    assert client.put("/admin/ai/routes/unknown", json={}, headers=h(admin)).status_code == 404
    assert client.put("/admin/ai/routes/hint", json={"enabled": True, "chain": []}, headers=h(admin)).status_code == 422
    assert client.put("/admin/ai/routes/hint", json={"enabled": True, "chain": [{"model": mid}, {"model": mid}]},
                      headers=h(admin)).status_code == 422
    assert client.put("/admin/ai/routes/hint", json={"enabled": True, "allow_external": False, "chain": [{"model": mid}]},
                      headers=h(admin)).status_code == 422
    r = client.put("/admin/ai/routes/hint", json={"enabled": True, "chain": [{"model": mid, "timeout_s": 10}]}, headers=h(admin))
    assert r.status_code == 200 and r.json()["chain"] == [{"model": mid, "timeout_s": 10.0}]

    # Тест модели к реальному провайдеру требует подтверждения стоимости.
    assert client.post("/admin/ai/test", json={"model_id": mid, "prompt": "2+2?"}, headers=h(admin)).status_code == 409
    r = client.post("/admin/ai/test", json={"model_id": mid, "prompt": "2+2?", "confirm_cost": True}, headers=h(admin))
    assert r.json()["ok"] and r.json()["text"] == "Ответ модели" and r.json()["is_test"] is False
    log = db.query(AIRequestLog).order_by(AIRequestLog.id.desc()).first()
    assert log.purpose == "playground" and log.actor_ref == f"admin:{admin.id}"

    usage = client.get("/admin/ai/usage?group_by=model", headers=h(admin)).json()
    row = usage["rows"][0]
    assert row["ok"] == 1 and row["input_tokens_reported"] == 3 and row["ok_cost_unknown"] == 1 and row["cost"] is None
    logs = client.get("/admin/ai/logs", headers=h(admin)).json()
    assert logs["total"] >= 1 and "2+2" not in json.dumps(logs)


def test_settings_validation(client, admin, provider):
    assert client.put("/admin/ai/settings/limits", json={"max_concurrency": 1000}, headers=h(admin)).status_code == 422
    assert client.put("/admin/ai/settings/limits", json={"evil": 1}, headers=h(admin)).status_code == 422
    assert client.put("/admin/ai/settings/assistant", json={"mode": "rm -rf"}, headers=h(admin)).status_code == 422
    r = client.put("/admin/ai/settings/assistant", json={"mode": "hybrid"}, headers=h(admin))
    assert r.json()["mode"] == "hybrid"
    assert client.get("/admin/ai/settings", headers=h(admin)).json()["assistant"]["mode"] == "hybrid"


def test_overview_makes_no_provider_calls(client, admin, provider):
    create_conn(client, admin)
    before = len(provider.requests)
    assert client.get("/admin/ai/overview", headers=h(admin)).status_code == 200
    assert client.get("/admin/ai/models", headers=h(admin)).status_code == 200
    assert len(provider.requests) == before


def test_mock_provider_hidden_in_production(client, admin, provider, monkeypatch):
    monkeypatch.delenv("AI_ALLOW_MOCK_PROVIDER", raising=False)
    keys = [p["key"] for p in client.get("/admin/ai/catalog", headers=h(admin)).json()["providers"]]
    assert "mock" not in keys and "gigachat" in keys and "anthropic" in keys
    assert client.post("/admin/ai/connections", json={"provider": "mock", "name": "m"}, headers=h(admin)).status_code == 422


def test_rotate_secrets_reencrypts_with_new_active_key(client, admin, provider, db, monkeypatch):
    """После добавления нового ключа API перешифровывает секреты; старый ключ можно убрать."""
    from app.ai import secrets as secretbox
    assert create_conn(client, admin).status_code == 201
    conn = db.query(AIConnection).one()
    assert secretbox.key_version(conn.secrets["api_key"]) == "v1"
    new_key = base64.b64encode(b"n" * 32).decode()
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v2:{new_key},v1:{KEY}")
    r = client.post("/admin/ai/secrets/rotate", headers=h(admin))
    assert r.status_code == 200 and r.json()["rotated"] == 1 and r.json()["active_version"] == "v2"
    assert SECRET not in r.text
    db.expire_all()
    token = db.query(AIConnection).one().secrets["api_key"]
    assert secretbox.key_version(token) == "v2"
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v2:{new_key}")  # старый ключ удалён
    assert secretbox.decrypt(token, conn.uid, "api_key") == SECRET
