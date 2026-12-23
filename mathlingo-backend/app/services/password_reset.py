# app/services/password_reset.py
"""
R4: сброс пароля. Токен одноразовый и живёт в Redis (TTL), не в БД —
не нужна отдельная таблица/миграция, а истечение и удаление после
использования обрабатывает сам Redis (тот же паттерн, что CSRF-токены,
см. app/services/cache.py и main.py).
"""
import hashlib
import logging
import secrets
import threading
from typing import Optional

from sqlalchemy.orm import Session

from app.auth import hash_password, invalidate_all_sessions
from app.models import User
from app.services import cache
from app.services.email import EmailProvider, default_provider

logger = logging.getLogger("mathlingo.security")

RESET_TOKEN_TTL = 1800  # 30 минут
RESET_TOKEN_PREFIX = "password_reset:"

RATE_LIMIT_PREFIX = "password_reset_rate:"
RATE_LIMIT_WINDOW = 3600  # 1 час
RATE_LIMIT_MAX_REQUESTS = 3


def _token_key(token: str) -> str:
    # В Redis лежит только хеш токена: дамп или MONITOR Redis не даёт готовых
    # ссылок сброса.
    return RESET_TOKEN_PREFIX + hashlib.sha256(token.encode()).hexdigest()


def _rate_limit_key(email: str) -> str:
    return f"{RATE_LIMIT_PREFIX}{email.lower()}"


def _is_rate_limited(email: str) -> bool:
    """
    Максимум RATE_LIMIT_MAX_REQUESTS запросов на email в RATE_LIMIT_WINDOW —
    без этого /request можно было бы использовать для спама письмами на
    чужой адрес.
    """
    client = cache.get_client()
    key = _rate_limit_key(email)
    count = client.incr(key)
    if count == 1 or client.ttl(key) == -1:  # -1: EXPIRE потерялся, см. rate_limit.check
        client.expire(key, RATE_LIMIT_WINDOW)
    return count > RATE_LIMIT_MAX_REQUESTS


def request_reset(
    db: Session,
    email: str,
    frontend_base_url: str,
    provider: Optional[EmailProvider] = None,
) -> None:
    """
    Всегда молча отрабатывает, независимо от того, существует ли email —
    иначе эндпоинт можно было бы использовать для перебора зарегистри-
    рованных адресов (user enumeration). Письмо реально уходит только
    если email существует и не превышен rate-limit.
    """
    provider = provider or default_provider()

    if _is_rate_limited(email):
        return

    user = db.query(User).filter(User.email == email, User.is_active == True).first()
    if not user:
        return

    token = secrets.token_urlsafe(32)
    cache.get_client().setex(_token_key(token), RESET_TOKEN_TTL, str(user.id))

    reset_link = f"{frontend_base_url}/reset-password?token={token}"
    letter = dict(
        to=user.email,
        subject="Восстановление пароля MathLingo",
        body=(
            f"Здравствуйте, {user.username}!\n\n"
            f"Чтобы задать новый пароль, перейдите по ссылке (действует 30 минут):\n"
            f"{reset_link}\n\n"
            f"Если вы не запрашивали сброс пароля — просто проигнорируйте это письмо."
        ),
    )

    # Ни ошибка отправки, ни её длительность не должны отличать зарегистрированный
    # адрес от незнакомого.
    if getattr(provider, "background", False):
        threading.Thread(target=_deliver, args=(provider, letter), daemon=True).start()
    else:
        _deliver(provider, letter)


def _deliver(provider: EmailProvider, letter: dict) -> None:
    try:
        provider.send(**letter)
    except Exception as e:  # noqa: BLE001 — текст письма (в нём ссылка) в лог не идёт
        logger.warning("password_reset_email_failed error=%s", type(e).__name__)


def confirm_reset(db: Session, token: str, new_password: str) -> bool:
    """True при успехе, False если токен невалиден/истёк. Токен одноразовый — удаляется сразу при чтении."""
    key = _token_key(token)
    client = cache.get_client()
    # GETDEL атомарен: два параллельных запроса с одним токеном не пройдут оба.
    user_id = client.getdel(key)
    if not user_id:
        return False

    user = db.query(User).filter(User.id == int(user_id)).first()
    if not user:
        return False

    user.hashed_password = hash_password(new_password)
    # Сброс пароля завершает все сессии: если пароль сбрасывают из-за
    # захвата аккаунта, украденная кука должна перестать работать.
    invalidate_all_sessions(user)
    db.commit()
    logger.info("password_reset_completed user_id=%s", user.id)
    return True
