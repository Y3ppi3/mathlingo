"""
Authentication: password hashing, token issuance and request authentication.

Two kinds of sessions exist and must never be interchangeable:

* student sessions: JWT without a ``role`` claim, delivered in the httpOnly
  cookie ``token`` (or, for API clients and tests, an ``Authorization: Bearer``
  header);
* staff (admin) sessions: JWT with ``role == "admin"``, delivered in the
  httpOnly cookie ``admin_token`` (or a Bearer header).

Before the audit (SEC-001) a *student* token was accepted on admin endpoints
whenever an ``Admin`` row had the same email. Registration does not verify
email ownership, so anyone could register a student account with a known staff
email and receive full superadmin rights. Admin authentication now requires an
admin token and nothing else.

Every token carries ``iat`` and ``jti``. ``jti`` lets logout revoke a single
token (Redis denylist until its natural expiry); ``iat`` is compared with the
account's ``token_valid_after`` so a password change or reset ends every
existing session of that account.
"""
import calendar
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional, Sequence, Tuple, Union

import jwt
from dotenv import load_dotenv
from fastapi import Depends, HTTPException, Request, status
from passlib.context import CryptContext
from sqlalchemy.orm import Session

from app.config import IS_LOCAL
from app.database import get_db
from app.models import Admin, User
from app.services import cache

load_dotenv()

SECRET_KEY = os.getenv("SECRET_KEY")
if not SECRET_KEY:
    raise RuntimeError(
        "SECRET_KEY не найден в .env! Задайте SECRET_KEY перед запуском "
        "приложения — использование значения по умолчанию небезопасно."
    )
# HS256 with a short key can be brute-forced offline from any issued token.
# Production refuses to start with a weak key instead of running insecurely.
MIN_SECRET_KEY_LENGTH = 32
if not IS_LOCAL and len(SECRET_KEY) < MIN_SECRET_KEY_LENGTH:
    raise RuntimeError(
        f"SECRET_KEY короче {MIN_SECRET_KEY_LENGTH} символов. Сгенерируйте: "
        "python -c \"import secrets; print(secrets.token_urlsafe(48))\""
    )

ALGORITHM = "HS256"

USER_COOKIE = "token"
ADMIN_COOKIE = "admin_token"

# Lifetime of a token issued without an explicit expires_delta. It matches the
# default cookie lifetime (1 day): previously the JWT lived 7 days while the
# cookie lived 1, so a copied token outlived the session the user saw.
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24
ADMIN_SESSION_SECONDS = 60 * 60 * 8

# Passwords: no silent truncation. bcrypt only looks at the first 72 bytes;
# Argon2id has no such limit. The upper bound only protects the server from
# hashing megabyte-sized inputs.
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 1024

# New hashes are Argon2id; existing bcrypt hashes keep verifying and are
# re-hashed transparently on the next successful login (verify_and_update).
pwd_context = CryptContext(
    schemes=["argon2", "bcrypt"],
    deprecated="auto",
    argon2__type="ID",
    bcrypt__rounds=12,
    bcrypt__ident="2b",
)

_DUMMY_HASH: Optional[str] = None

REVOKED_JTI_PREFIX = "auth:revoked:"


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return pwd_context.verify(plain_password, hashed_password)
    except (ValueError, TypeError):
        return False


def verify_and_update(plain_password: str, hashed_password: Optional[str]) -> Tuple[bool, Optional[str]]:
    """
    Verifies a password and returns (ok, new_hash). new_hash is set when the
    stored hash uses a deprecated scheme and should be replaced.

    When the account does not exist (hashed_password is None) a dummy hash is
    still verified, so the response time does not reveal whether the email is
    registered.
    """
    global _DUMMY_HASH
    if hashed_password is None:
        if _DUMMY_HASH is None:
            _DUMMY_HASH = pwd_context.hash(secrets.token_urlsafe(16))
        pwd_context.verify(plain_password, _DUMMY_HASH)
        return False, None
    try:
        return pwd_context.verify_and_update(plain_password, hashed_password)
    except (ValueError, TypeError):
        return False, None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    now = _now()
    expire = now + (expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.update({
        "exp": expire,
        "iat": int(now.timestamp()),
        "jti": secrets.token_urlsafe(16),
    })
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def create_admin_token(admin: Admin, amr: Sequence[str] = ("pwd",), auth_time: Optional[int] = None) -> str:
    # "role": "admin" is the token type marker. The RBAC role is always read
    # from the database (require_role), never trusted from the token.
    # amr — чем подтверждён вход (pwd, otp, recovery); auth_time — когда
    # сотрудник последний раз вводил пароль (повторная аутентификация, ADMIN_MFA.md).
    return create_access_token(
        {"sub": admin.email, "role": "admin", "amr": list(amr),
         "auth_time": int(auth_time if auth_time is not None else _now().timestamp())},
        expires_delta=timedelta(seconds=ADMIN_SESSION_SECONDS),
    )


MFA_PENDING_COOKIE = "ml_admin_mfa"
MFA_PENDING_SECONDS = 300


def create_mfa_pending_token(admin: Admin) -> str:
    """Промежуточный токен «пароль верен, ждём второй фактор» — не сессия."""
    return create_access_token({"sub": admin.email, "purpose": "admin_mfa"},
                               expires_delta=timedelta(seconds=MFA_PENDING_SECONDS))


# Пути, доступные сотруднику, которому MFA обязательна, но ещё не включена.
MFA_ENROLLMENT_PATHS = ("/admin/me", "/admin/logout", "/admin/mfa", "/admin/reauth")
REAUTH_MAX_AGE_S = int(os.getenv("ADMIN_REAUTH_SECONDS", "900"))


def decode_token(token: str) -> dict:
    """Validates signature, algorithm, expiry and revocation. Raises jwt.PyJWTError."""
    payload = jwt.decode(
        token,
        SECRET_KEY,
        algorithms=[ALGORITHM],
        options={"require": ["exp", "sub"]},
    )
    jti = payload.get("jti")
    if jti and cache.get_client().exists(f"{REVOKED_JTI_PREFIX}{jti}"):
        raise jwt.InvalidTokenError("revoked")
    return payload


def revoke_token(token: Optional[str]) -> None:
    """Puts a token on the denylist until it would have expired anyway."""
    if not token:
        return
    try:
        payload = decode_token(token)
    except jwt.PyJWTError:
        return
    jti = payload.get("jti")
    if not jti:
        return
    ttl = int(payload["exp"] - _now().timestamp())
    if ttl > 0:
        cache.get_client().setex(f"{REVOKED_JTI_PREFIX}{jti}", ttl, "1")


def invalidate_all_sessions(account: Union[User, Admin]) -> None:
    """Every token issued before this moment stops working (caller commits)."""
    account.token_valid_after = datetime.utcnow().replace(microsecond=0)


def _issued_after_invalidation(account: Union[User, Admin], payload: dict) -> bool:
    valid_after = getattr(account, "token_valid_after", None)
    if valid_after is None:
        return True
    iat = payload.get("iat")
    if iat is None:
        return False
    return int(iat) >= calendar.timegm(valid_after.utctimetuple())


def _credential(request: Request, cookie_name: str) -> Optional[str]:
    """
    The Authorization header wins over cookies. When it is present, cookies are
    ignored entirely; this is what makes the CSRF middleware's
    "header-authenticated requests skip CSRF" rule safe.
    """
    auth_header = request.headers.get("Authorization")
    if auth_header is not None:
        if auth_header.startswith("Bearer "):
            return auth_header[len("Bearer "):].strip() or None
        return None
    return request.cookies.get(cookie_name)


def get_token_from_request(request: Request) -> Optional[str]:
    """Student credential: Bearer header or the `token` cookie."""
    return _credential(request, USER_COOKIE)


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_admin_current_user(request: Request, db: Session = Depends(get_db)) -> Admin:
    token = _credential(request, ADMIN_COOKIE)
    if not token:
        raise _unauthorized("Отсутствует токен авторизации")

    try:
        payload = decode_token(token)
    except jwt.PyJWTError:
        raise _unauthorized("Недействительный токен авторизации")

    if payload.get("role") != "admin":
        # A student token is never an admin credential, whatever its email.
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Доступ запрещен - требуются права администратора",
        )

    admin = db.query(Admin).filter(Admin.email == payload.get("sub")).first()
    if admin is None or not _issued_after_invalidation(admin, payload):
        raise _unauthorized("Недействительный токен авторизации")
    if not admin.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Аккаунт деактивирован")
    from app.services import mfa
    enabled = mfa.is_enabled(db, admin.id)
    if enabled and not ({"otp", "recovery"} & set(payload.get("amr") or [])):
        # Сессия выдана без второго фактора, а он у сотрудника включён.
        raise _unauthorized("Требуется второй фактор")
    if not enabled and mfa.is_required(admin) and not request.url.path.startswith(MFA_ENROLLMENT_PATHS):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "mfa_enrollment_required",
                                    "message": "Для вашей роли нужна двухфакторная аутентификация — включите её в профиле"})
    request.state.admin_token_payload = payload
    return admin


def assert_recent_auth(request: Request) -> None:
    """То же, что require_recent_auth, для проверки внутри обработчика (когда
    чувствительность зависит от тела запроса)."""
    payload = getattr(request.state, "admin_token_payload", None) or {}
    auth_time = payload.get("auth_time")
    if auth_time is None or _now().timestamp() - int(auth_time) > REAUTH_MAX_AGE_S:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "reauth_required", "message": "Подтвердите вход, чтобы продолжить"})


def require_recent_auth(request: Request, current_admin: Admin = Depends(get_admin_current_user)) -> Admin:
    """Чувствительное действие: пароль (и второй фактор, если включён) вводился не
    раньше REAUTH_MAX_AGE_S назад. Иначе 403 reauth_required — интерфейс попросит
    подтвердить вход (POST /admin/reauth) и повторит действие."""
    assert_recent_auth(request)
    return current_admin


def require_role(*roles: str):
    """
    RBAC dependency. Checks Admin.role from the database rather than the token,
    so a role change takes effect immediately.
    """
    def dependency(current_admin: Admin = Depends(get_admin_current_user)) -> Admin:
        if current_admin.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Недостаточно прав для выполнения этого действия",
            )
        return current_admin

    return dependency


def get_admin_current_user_optional(request: Request, db: Session = Depends(get_db)) -> Optional[Admin]:
    try:
        return get_admin_current_user(request, db)
    except HTTPException:
        return None


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = get_token_from_request(request)
    if not token:
        raise _unauthorized("Токен отсутствует")

    try:
        payload = decode_token(token)
    except jwt.PyJWTError:
        raise _unauthorized("Недействительный токен")

    if payload.get("role") is not None:
        # Admin tokens are not student sessions (staff and students are
        # separate tables; an email match between them means nothing).
        raise _unauthorized("Недействительный токен")

    user = db.query(User).filter(User.email == payload.get("sub")).first()
    if user is None or not _issued_after_invalidation(user, payload):
        raise _unauthorized("Недействительный токен")

    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Аккаунт деактивирован")
    return user


def get_any_user(request: Request, db: Session = Depends(get_db)) -> Union[User, Admin]:
    """Staff session if one is presented, otherwise a student session."""
    admin = get_admin_current_user_optional(request, db)
    if admin is not None:
        return admin
    return get_current_user(request, db)
