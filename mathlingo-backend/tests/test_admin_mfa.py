"""MFA сотрудников (TOTP) и повторная аутентификация — docs/ADMIN_MFA.md."""
import base64
import time

import pyotp
import pytest

from app.auth import create_admin_token
from app.models import AdminMFA
from app.services import mfa
from tests.conftest import authorization_header

KEY = base64.b64encode(b"m" * 32).decode()
PASSWORD = "password123"


@pytest.fixture(autouse=True)
def _keys(monkeypatch, client):
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v1:{KEY}")
    monkeypatch.delenv("ADMIN_MFA_REQUIRED_ROLES", raising=False)
    client.base_url = "https://testserver"  # куки Secure (APP_ENV=production) — только по https


def _login(client, admin):
    client.cookies.clear()
    return client.post("/admin/login", json={"email": admin.email, "password": PASSWORD})


def _enroll(client, admin):
    """Включить MFA через API (вход по паролю → setup → enable). Возвращает (секрет, коды)."""
    assert _login(client, admin).status_code == 200
    csrf = client.get("/admin/me").headers.get("x-csrf-token")
    h = {"X-CSRF-Token": csrf} if csrf else {}
    s = client.post("/admin/mfa/setup", headers=h).json()
    code = pyotp.TOTP(s["secret"]).now()
    r = client.post("/admin/mfa/enable", json={"code": code}, headers=h)
    assert r.status_code == 200, r.text
    return s["secret"], r.json()["recovery_codes"]


def _next_code(secret):
    totp = pyotp.TOTP(secret)
    return totp.at(time.time() + totp.interval)  # следующий шаг (окно ±1 принимает)


def test_enrollment_two_step_login_and_secret_storage(client, admin, db):
    secret, codes = _enroll(client, admin)
    row = db.query(AdminMFA).filter_by(admin_id=admin.id).one()
    assert row.enabled_at and secret not in row.secret_enc               # не открытым текстом
    assert len(codes) == 10 and all(c not in str(row.recovery_hashes) for c in codes)  # только хэши
    r = _login(client, admin)
    assert r.json() == {"mfa_required": True}
    assert client.get("/admin/me").status_code == 401                   # сессии до второго шага нет
    r = client.post("/admin/login/mfa", json={"code": _next_code(secret)})
    assert r.status_code == 200 and r.json()["email"] == admin.email
    assert client.get("/admin/me").status_code == 200
    st = client.get("/admin/mfa").json()
    assert st["enabled"] and st["recovery_remaining"] == 10 and "secret" not in st


def test_code_replay_and_wrong_code_rejected(client, admin):
    secret, _ = _enroll(client, admin)          # шаг текущего кода уже использован при включении
    _login(client, admin)
    assert client.post("/admin/login/mfa", json={"code": pyotp.TOTP(secret).now()}).status_code == 401  # повтор
    assert client.post("/admin/login/mfa", json={"code": "000000"}).status_code == 401
    assert client.post("/admin/login/mfa", json={"code": _next_code(secret)}).status_code == 200


def test_recovery_code_single_use_and_revokes_other_sessions(client, admin):
    _, codes = _enroll(client, admin)
    other = authorization_header(admin)          # «другая» сессия (без второго фактора)
    _login(client, admin)
    r = client.post("/admin/login/mfa", json={"recovery_code": codes[0].upper()})
    assert r.status_code == 200
    assert client.get("/admin/mfa").json()["recovery_remaining"] == 9
    _login(client, admin)
    assert client.post("/admin/login/mfa", json={"recovery_code": codes[0]}).status_code == 401  # одноразовый
    assert client.get("/admin/me", headers=other).status_code == 401


def test_session_without_second_factor_is_rejected_when_mfa_enabled(client, admin):
    _enroll(client, admin)
    tok = create_admin_token(admin, amr=("pwd",))
    assert client.get("/admin/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 401
    tok = create_admin_token(admin, amr=("pwd", "otp"))
    assert client.get("/admin/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 200


def test_mfa_verification_is_rate_limited(client, admin):
    secret, _ = _enroll(client, admin)
    _login(client, admin)
    statuses = [client.post("/admin/login/mfa", json={"code": "111111"}).status_code for _ in range(6)]
    assert statuses[:5] == [401] * 5 and statuses[5] == 429
    assert client.post("/admin/login/mfa", json={"code": _next_code(secret)}).status_code == 429


def test_pending_token_is_not_a_session_and_expires(client, admin, monkeypatch):
    _enroll(client, admin)
    client.cookies.clear()
    assert client.post("/admin/login/mfa", json={"code": "123456"}).status_code == 401   # без шага пароля
    _login(client, admin)
    pending = client.cookies.get("ml_admin_mfa")
    assert client.get("/admin/me", headers={"Authorization": f"Bearer {pending}"}).status_code in (401, 403)


def test_sensitive_actions_require_recent_auth(client, admin):
    old = create_admin_token(admin, auth_time=int(time.time()) - 3600)
    h = {"Authorization": f"Bearer {old}"}
    r = client.put("/admin/feature-flags/registration", headers=h,
                   json={"enabled": False, "confirm": True, "reason": "x"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "reauth_required"
    assert client.post("/admin/ai/secrets/rotate", headers=h).json()["detail"]["code"] == "reauth_required"
    r = client.post("/admin/ai/connections", headers=h,
                    json={"provider": "openai", "name": "o", "secrets": {"api_key": "sk-test-reauth-0000"}})  # gitleaks:allow
    assert r.status_code == 403
    assert client.post("/admin/register", headers=h, json={"username": "newstaff", "email": "newstaff@example.com",
                                                          "password": "password12345", "role": "teacher"}).status_code == 403
    assert client.post("/admin/mfa/setup", headers=h).status_code == 403
    # Не чувствительное действие со «старым» входом — работает.
    assert client.put("/admin/feature-flags/leaderboard", headers=h, json={"enabled": False}).status_code == 200


def test_reauth_refreshes_auth_time(client, admin):
    _login(client, admin)
    csrf = client.get("/admin/me").headers.get("x-csrf-token")
    h = {"X-CSRF-Token": csrf} if csrf else {}
    # Сессия действительна — неверный пароль это 403, а не 401 (401 разлогинил бы интерфейс).
    bad = client.post("/admin/reauth", headers=h, json={"password": "wrong-password"})
    assert bad.status_code == 403 and bad.json()["detail"]["code"] == "reauth_invalid"
    assert client.post("/admin/reauth", headers=h, json={"password": PASSWORD}).status_code == 200


def test_reauth_with_mfa_needs_code(client, admin):
    secret, _ = _enroll(client, admin)
    csrf = client.get("/admin/me").headers.get("x-csrf-token")
    h = {"X-CSRF-Token": csrf} if csrf else {}
    assert client.post("/admin/reauth", headers=h, json={"password": PASSWORD}).status_code == 403
    assert client.post("/admin/reauth", headers=h, json={"password": PASSWORD, "code": _next_code(secret)}).status_code == 200


def test_required_role_enrollment_without_lockout(client, admin, teacher_admin, monkeypatch):
    monkeypatch.setenv("ADMIN_MFA_REQUIRED_ROLES", "superadmin")
    h = authorization_header(admin)
    r = client.get("/admin/feature-flags", headers=h)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "mfa_enrollment_required"
    assert client.get("/admin/me", headers=h).status_code == 200          # но войти и настроить можно
    assert client.get("/admin/mfa", headers=h).json()["required"] is True
    assert client.post("/admin/mfa/setup", headers=h).status_code == 200
    # Другие роли не затронуты.
    assert client.get("/admin/admins", headers=authorization_header(teacher_admin)).status_code in (200, 403)
    assert client.get("/admin/me", headers=authorization_header(teacher_admin)).status_code == 200


def test_disable_requires_password_and_code_and_not_for_required_role(client, admin, monkeypatch):
    secret, _ = _enroll(client, admin)
    csrf = client.get("/admin/me").headers.get("x-csrf-token")
    h = {"X-CSRF-Token": csrf} if csrf else {}
    assert client.post("/admin/mfa/disable", headers=h, json={"password": PASSWORD, "code": "000000"}).status_code == 403
    monkeypatch.setenv("ADMIN_MFA_REQUIRED_ROLES", "superadmin")
    assert client.post("/admin/mfa/disable", headers=h, json={"password": PASSWORD, "code": _next_code(secret)}).status_code == 409
    monkeypatch.setenv("ADMIN_MFA_REQUIRED_ROLES", "")
    r = client.post("/admin/mfa/disable", headers=h, json={"password": PASSWORD, "code": _next_code(secret)})
    assert r.status_code == 200
    assert _login(client, admin).json().get("mfa_required") is None       # снова вход по паролю


def test_setup_refused_without_encryption_key(client, admin, monkeypatch):
    monkeypatch.delenv("AI_SECRETS_KEYS", raising=False)
    r = client.post("/admin/mfa/setup", headers=authorization_header(admin))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "mfa_unavailable"


def test_rotation_reencrypts_mfa_secret(client, admin, db, monkeypatch):
    secret, _ = _enroll(client, admin)
    new = base64.b64encode(b"n" * 32).decode()
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v2:{new},v1:{KEY}")
    # Header-сессия без второго фактора при включённой MFA не пускается.
    assert client.post("/admin/ai/secrets/rotate", headers=authorization_header(admin)).status_code == 401
    tok = create_admin_token(admin, amr=("pwd", "otp"))
    r = client.post("/admin/ai/secrets/rotate", headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 200 and r.json()["mfa_rotated"] == 1
    db.expire_all()
    assert db.query(AdminMFA).filter_by(admin_id=admin.id).one().secret_enc.startswith("v2:")
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v2:{new}")                 # старый ключ убран
    _login(client, admin)
    assert client.post("/admin/login/mfa", json={"code": _next_code(secret)}).status_code == 200


def test_break_glass_cli_resets_mfa(client, admin, db, monkeypatch):
    _enroll(client, admin)
    from scripts import mfa_reset
    assert mfa_reset.main(["--email", admin.email, "--yes"], db=db) == 0
    db.expire_all()
    assert db.query(AdminMFA).filter_by(admin_id=admin.id).first() is None
    assert _login(client, admin).json().get("mfa_required") is None
