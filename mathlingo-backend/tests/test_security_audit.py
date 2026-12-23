"""
Regression tests for the findings of the 2026-12 security audit
(docs/audit/SECURITY_AUDIT.md). Each test names the finding it guards.
"""
from datetime import timedelta

import pytest

from app.auth import (
    ADMIN_COOKIE, USER_COOKIE, create_access_token, create_admin_token, hash_password,
    pwd_context, verify_and_update,
)
from app.models import Admin, User
from app.services import cache, password_reset
from app.services.email import EmailProvider, UnconfiguredEmailProvider
from tests.conftest import authorization_header


@pytest.fixture(autouse=True)
def _https(client):
    # Session cookies are Secure; httpx only sends them back over https.
    client.base_url = "https://testserver"


def _login_cookie(client, email, password):
    response = client.post("/api/login/", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return client.cookies.get(USER_COOKIE)


def _csrf(client, path="/api/me"):
    response = client.get(path)
    assert response.status_code == 200, response.text
    return response.headers["x-csrf-token"]


# --- SEC-001: student account with a staff email must not become admin -----

def test_student_registered_with_admin_email_gets_no_admin_access(client, admin):
    response = client.post(
        "/api/register/",
        json={"username": "impostor", "email": admin.email, "password": "Attacker-pass-1"},
    )
    assert response.status_code == 200  # separate tables: registration itself succeeds

    assert client.get("/admin/admins").status_code in (401, 403)
    assert client.get("/admin/users").status_code in (401, 403)
    assert client.post("/admin/users/bulk-status", json={"ids": [1], "is_active": False}).status_code in (401, 403)


def test_student_bearer_token_with_admin_email_is_rejected(client, admin):
    token = create_access_token({"sub": admin.email})
    response = client.get("/admin/users", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 403


def test_admin_token_is_not_a_student_session(client, admin, user):
    response = client.get("/api/me", headers=authorization_header(admin))
    assert response.status_code == 401


def test_forged_role_claim_needs_the_signing_key(client, admin):
    import jwt as pyjwt

    forged = pyjwt.encode({"sub": admin.email, "role": "admin", "exp": 9999999999}, "wrong-key", algorithm="HS256")
    assert client.get("/admin/users", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    unsigned = pyjwt.encode({"sub": admin.email, "role": "admin", "exp": 9999999999}, None, algorithm="none")
    assert client.get("/admin/users", headers={"Authorization": f"Bearer {unsigned}"}).status_code == 401


# --- SEC-002: first-admin bootstrap ------------------------------------------

def test_admin_bootstrap_is_closed_without_secret(client, monkeypatch):
    monkeypatch.delenv("ADMIN_BOOTSTRAP_TOKEN", raising=False)
    response = client.post(
        "/admin/register",
        json={"username": "squatter", "email": "squatter@example.com", "password": "Squatter-pass-1"},
    )
    assert response.status_code == 403


def test_admin_bootstrap_rejects_wrong_secret(client, monkeypatch):
    monkeypatch.setenv("ADMIN_BOOTSTRAP_TOKEN", "the-real-bootstrap-secret-123")
    response = client.post(
        "/admin/register",
        headers={"X-Admin-Bootstrap-Token": "guess"},
        json={"username": "squatter", "email": "squatter@example.com", "password": "Squatter-pass-1"},
    )
    assert response.status_code == 403


# --- SEC-003/SEC-004: admin session in an httpOnly cookie, CSRF on admin ------

def test_admin_login_sets_httponly_cookie_and_returns_no_token(client, admin):
    response = client.post("/admin/login", json={"email": admin.email, "password": "password123"})
    assert response.status_code == 200
    assert "token" not in response.json()
    set_cookie = response.headers["set-cookie"]
    assert f"{ADMIN_COOKIE}=" in set_cookie
    assert "HttpOnly" in set_cookie and "Secure" in set_cookie and "SameSite=strict" in set_cookie


def test_admin_cookie_mutation_requires_csrf(client, admin, user):
    client.post("/admin/login", json={"email": admin.email, "password": "password123"})

    no_csrf = client.put(f"/admin/users/{user.id}/status", json={"is_active": False})
    assert no_csrf.status_code == 403

    csrf = _csrf(client, "/admin/me")
    ok = client.put(f"/admin/users/{user.id}/status", json={"is_active": False}, headers={"X-CSRF-Token": csrf})
    assert ok.status_code == 200


def test_csrf_token_of_student_session_is_bound_to_that_session(client, user, db):
    other = User(username="other", email="other@example.com", hashed_password=hash_password("password123"))
    db.add(other)
    db.commit()

    _login_cookie(client, other.email, "password123")
    foreign_csrf = _csrf(client)

    client.cookies.clear()
    _login_cookie(client, user.email, "password123")
    response = client.put("/api/me/update", json={"username": "renamed"}, headers={"X-CSRF-Token": foreign_csrf})
    assert response.status_code == 403


def test_cross_site_origin_is_rejected_for_cookie_requests(client, user):
    _login_cookie(client, user.email, "password123")
    csrf = _csrf(client)
    response = client.put(
        "/api/me/update",
        json={"username": "renamed"},
        headers={"X-CSRF-Token": csrf, "Origin": "https://evil.example"},
    )
    assert response.status_code == 403


# --- SEC-005: rate limiting --------------------------------------------------

def test_login_is_rate_limited_per_account(client, user):
    from app.services import rate_limit

    for _ in range(rate_limit.LOGIN_PER_ACCOUNT.limit):
        assert client.post("/api/login/", json={"email": user.email, "password": "wrong"}).status_code == 400
    blocked = client.post("/api/login/", json={"email": user.email, "password": "password123"})
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) > 0


def test_admin_login_is_rate_limited(client, admin):
    from app.services import rate_limit

    for _ in range(rate_limit.ADMIN_LOGIN_PER_ACCOUNT.limit):
        client.post("/admin/login", json={"email": admin.email, "password": "wrong"})
    assert client.post("/admin/login", json={"email": admin.email, "password": "password123"}).status_code == 429


def test_spoofed_forwarded_for_does_not_change_the_bucket(client, user, monkeypatch):
    from app.services import rate_limit

    monkeypatch.delenv("TRUSTED_CLIENT_IP_HEADER", raising=False)
    monkeypatch.setattr(rate_limit, "LOGIN_PER_IP", rate_limit.Limit("login:ip", 3, 900))
    statuses = [
        client.post(
            "/api/login/",
            json={"email": f"nobody{i}@example.com", "password": "x"},
            headers={"X-Forwarded-For": f"10.0.0.{i}"},
        ).status_code
        for i in range(5)
    ]
    assert statuses[-1] == 429


# --- SEC-006: session invalidation -------------------------------------------

def test_logout_revokes_the_token_server_side(client, user):
    token = _login_cookie(client, user.email, "password123")
    assert client.post("/api/logout/").status_code == 200

    client.cookies.clear()
    replay = client.get("/api/me", headers={"Authorization": f"Bearer {token}"})
    assert replay.status_code == 401


def test_password_reset_ends_existing_sessions(client, user, monkeypatch):
    sent = []

    class Capture(EmailProvider):
        def send(self, to, subject, body):
            sent.append(body)

    monkeypatch.setattr(password_reset, "default_provider", lambda: Capture())
    old_token = create_access_token({"sub": user.email}, expires_delta=timedelta(days=1))
    # Make sure the old token is issued in an earlier second than the reset.
    import time
    time.sleep(1.1)

    client.post("/api/password-reset/request", json={"email": user.email})
    reset_token = sent[-1].split("token=")[1].split()[0]
    assert client.post(
        "/api/password-reset/confirm", json={"token": reset_token, "new_password": "Brand-new-pass-1"},
    ).status_code == 200

    assert client.get("/api/me", headers={"Authorization": f"Bearer {old_token}"}).status_code == 401
    assert _login_cookie(client, user.email, "Brand-new-pass-1")


# --- SEC-007: reset link must not reach production logs ----------------------

def test_production_email_provider_never_logs_the_body(caplog):
    UnconfiguredEmailProvider().send("a@example.com", "subject", "https://x/reset-password?token=SECRET123")
    assert "SECRET123" not in caplog.text


def test_reset_token_is_stored_hashed(client, user, monkeypatch):
    sent = []

    class Capture(EmailProvider):
        def send(self, to, subject, body):
            sent.append(body)

    monkeypatch.setattr(password_reset, "default_provider", lambda: Capture())
    client.post("/api/password-reset/request", json={"email": user.email})
    raw = sent[-1].split("token=")[1].split()[0]
    keys = cache.get_client().keys(f"{password_reset.RESET_TOKEN_PREFIX}*")
    assert keys and all(raw not in k for k in keys)


# --- SEC-008: passwords ------------------------------------------------------

def test_new_hashes_are_argon2id_and_bcrypt_is_upgraded_on_login(client, db):
    legacy = pwd_context.handler("bcrypt").hash("legacy-pass-123")
    item = User(username="legacy", email="legacy@example.com", hashed_password=legacy)
    db.add(item)
    db.commit()

    _login_cookie(client, "legacy@example.com", "legacy-pass-123")
    db.refresh(item)
    assert item.hashed_password.startswith("$argon2id$")


def test_password_longer_than_72_bytes_is_not_truncated():
    long_password = "a" * 80
    hashed = hash_password(long_password)
    assert verify_and_update("a" * 72 + "b" * 8, hashed)[0] is False
    assert verify_and_update(long_password, hashed)[0] is True


@pytest.mark.parametrize("password", ["short", "x" * 1025])
def test_registration_enforces_password_bounds(client, password):
    response = client.post(
        "/api/register/", json={"username": "newbie", "email": "newbie@example.com", "password": password},
    )
    assert response.status_code == 422


def test_registration_rejects_unexpected_fields(client):
    response = client.post(
        "/api/register/",
        json={"username": "newbie", "email": "newbie@example.com", "password": "Good-pass-123", "is_active": False},
    )
    assert response.status_code == 422


def test_profile_update_cannot_change_email(client, user):
    _login_cookie(client, user.email, "password123")
    csrf = _csrf(client)
    response = client.put(
        "/api/me/update", json={"email": "takeover@example.com"}, headers={"X-CSRF-Token": csrf},
    )
    assert response.status_code == 422


# --- SEC-009/010/011: headers, CORS, docs ------------------------------------

def test_security_headers_present(client):
    response = client.get("/healthz")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    csp = response.headers["content-security-policy"]
    assert "frame-ancestors 'none'" in csp and "object-src 'none'" in csp
    assert "'unsafe-eval'" not in csp and "script-src 'self'" in csp


def test_api_responses_are_not_cached(client, user):
    _login_cookie(client, user.email, "password123")
    assert client.get("/api/me").headers["cache-control"] == "no-store"


def test_production_cors_does_not_trust_localhost(client):
    response = client.options(
        "/api/me",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert response.headers.get("access-control-allow-origin") is None


def test_api_docs_hidden_in_production(client):
    assert client.get("/openapi.json").status_code == 404
    assert client.get("/docs").status_code == 404


@pytest.mark.parametrize("path", ["/admin/users?limit=100000", "/api/subjects/?limit=-1"])
def test_pagination_is_bounded(client, admin, path):
    response = client.get(path, headers=authorization_header(admin))
    assert response.status_code == 422


# --- Payments placeholder ----------------------------------------------------

def test_payment_endpoint_requires_authentication(client):
    response = client.post("/api/payments/create", json={"product_code": "x", "idempotency_key": "k" * 20})
    assert response.status_code == 401


def test_payment_endpoint_is_disabled_and_rejects_client_prices(client, user, monkeypatch):
    monkeypatch.delenv("PAYMENTS_ENABLED", raising=False)
    _login_cookie(client, user.email, "password123")
    csrf = _csrf(client)

    with_price = client.post(
        "/api/payments/create",
        json={"product_code": "premium", "idempotency_key": "k" * 20, "amount": 1},
        headers={"X-CSRF-Token": csrf},
    )
    assert with_price.status_code == 422

    disabled = client.post(
        "/api/payments/create",
        json={"product_code": "premium", "idempotency_key": "k" * 20},
        headers={"X-CSRF-Token": csrf},
    )
    assert disabled.status_code == 503
    assert disabled.json()["detail"]["code"] == "payments_disabled"

    monkeypatch.setenv("PAYMENTS_ENABLED", "true")
    enabled = client.post(
        "/api/payments/create",
        json={"product_code": "premium", "idempotency_key": "k" * 20},
        headers={"X-CSRF-Token": csrf},
    )
    assert enabled.status_code == 501


def test_deactivated_admin_cookie_stops_working(client, admin, db):
    client.post("/admin/login", json={"email": admin.email, "password": "password123"})
    assert client.get("/admin/me").status_code == 200
    admin.is_active = False
    db.commit()
    assert client.get("/admin/me").status_code == 403


# --- SEC-016: CSV import limits ------------------------------------------------

def test_csv_import_rejects_non_utf8_and_oversized_files(client, admin):
    headers = authorization_header(admin)
    bad = client.post(
        "/admin/tasks/import-csv", headers=headers,
        files={"file": ("tasks.csv", "title\n\xff\xfe".encode("latin-1"), "text/csv")},
    )
    assert bad.status_code == 400

    from app.routes import admin_tasks
    big = b"title\n" + b"x" * (admin_tasks.MAX_IMPORT_BYTES + 10)
    too_big = client.post("/admin/tasks/import-csv", headers=headers, files={"file": ("t.csv", big, "text/csv")})
    assert too_big.status_code == 413


def test_origin_check_accepts_lan_origins_only_when_configured():
    from starlette.requests import Request

    from app.security import _origin_allowed

    lan = r"http://192\.168\.\d{1,3}\.\d{1,3}:5173"

    def req(origin, host="192.168.1.20:8000", site=None):
        headers = [(b"origin", origin.encode()), (b"host", host.encode())]
        if site:
            headers.append((b"sec-fetch-site", site.encode()))
        return Request({"type": "http", "headers": headers})

    assert _origin_allowed(req("http://192.168.1.20:5173"), set(), lan)
    assert not _origin_allowed(req("http://192.168.1.20:5173"), set(), None)
    assert not _origin_allowed(req("https://evil.example"), set(), lan)
    # A proxy that rewrites Host: the browser's own same-origin signal decides.
    assert _origin_allowed(req("https://www.mathlingo.space", host="internal:8000", site="same-origin"), set())
    assert not _origin_allowed(req("https://evil.example", host="internal:8000", site="cross-site"), set())
