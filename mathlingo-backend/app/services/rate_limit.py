"""
Fixed-window rate limiting on top of Redis (already a hard dependency).

Counters are shared by every worker and instance, so the limits hold with
WEB_CONCURRENCY > 1 as well.

Client IP. Behind Render or Cloudflare the socket peer is the proxy, not the
visitor, and every visitor would share one bucket. Forwarding headers, on the
other hand, can be forged by anyone talking to the app directly. So a header
is only trusted when TRUSTED_CLIENT_IP_HEADER names it explicitly:

    TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP   # behind Cloudflare
    TRUSTED_CLIENT_IP_HEADER=X-Forwarded-For    # behind one proxy that appends

For X-Forwarded-For the right-most entry is used: that one is written by the
proxy in front of the app, the left part is whatever the client sent.

Per-account limits are the primary protection against password guessing; the
per-IP limits are a coarse second layer. Account counters expire on their own
(no permanent lockout an attacker could use to lock someone out for good) and
are cleared after a successful login.
"""
import logging
import os
from dataclasses import dataclass
from typing import Iterable, Optional

from fastapi import HTTPException, Request, status

from app.services import cache

logger = logging.getLogger("mathlingo.security")

PREFIX = "ratelimit:"


@dataclass(frozen=True)
class Limit:
    scope: str
    limit: int
    window_seconds: int


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


# Thresholds; each can be overridden through the environment.
LOGIN_PER_ACCOUNT = Limit("login:acct", _env_int("RL_LOGIN_PER_ACCOUNT", 10), 15 * 60)
LOGIN_PER_IP = Limit("login:ip", _env_int("RL_LOGIN_PER_IP", 50), 15 * 60)
ADMIN_LOGIN_PER_ACCOUNT = Limit("admin_login:acct", _env_int("RL_ADMIN_LOGIN_PER_ACCOUNT", 5), 15 * 60)
ADMIN_LOGIN_PER_IP = Limit("admin_login:ip", _env_int("RL_ADMIN_LOGIN_PER_IP", 20), 15 * 60)
# Второй фактор и повторная аутентификация сотрудника (docs/ADMIN_MFA.md): 6 цифр
# перебираются за 10^6 попыток — 5 попыток на аккаунт за 15 минут делают это бесполезным.
ADMIN_MFA_PER_ACCOUNT = Limit("admin_mfa:acct", _env_int("RL_ADMIN_MFA_PER_ACCOUNT", 5), 15 * 60)
ADMIN_MFA_PER_IP = Limit("admin_mfa:ip", _env_int("RL_ADMIN_MFA_PER_IP", 20), 15 * 60)
REGISTER_PER_IP = Limit("register:ip", _env_int("RL_REGISTER_PER_IP", 10), 60 * 60)
RESET_REQUEST_PER_IP = Limit("reset_request:ip", _env_int("RL_RESET_REQUEST_PER_IP", 10), 60 * 60)
INVITE_PER_ACCOUNT = Limit("invite:acct", _env_int("RL_INVITE_PER_ACCOUNT", 30), 10 * 60)
# Письма-приглашения: по числу писем у преподавателя и на один адрес от всех.
INVITE_EMAIL_PER_TEACHER = Limit("invite_mail:acct", _env_int("RL_INVITE_EMAIL_PER_TEACHER", 50), 24 * 60 * 60)
ROSTER_EMAIL_PER_TEACHER = Limit("roster_mail:acct", _env_int("RL_ROSTER_EMAIL_PER_TEACHER", 400), 24 * 60 * 60)
INVITE_EMAIL_PER_ADDRESS = Limit("invite_mail:to", _env_int("RL_INVITE_EMAIL_PER_ADDRESS", 3), 24 * 60 * 60)
RESET_CONFIRM_PER_IP = Limit("reset_confirm:ip", _env_int("RL_RESET_CONFIRM_PER_IP", 20), 60 * 60)
PAYMENT_PER_ACCOUNT = Limit("payment:acct", _env_int("RL_PAYMENT_PER_ACCOUNT", 10), 60 * 60)
# Подсказки Чубзика: 4 уровня на задание; 60 за 10 минут — с запасом для
# честной работы и преграда для перебора банка скриптом.
EXAM_HINT_PER_ACCOUNT = Limit("exam_hint:acct", _env_int("RL_EXAM_HINT_PER_ACCOUNT", 60), 10 * 60)
# Чубзик в занятии: каждое обращение — запрос к модели.
LESSON_AI_PER_ACCOUNT = Limit("lesson_ai:acct", _env_int("RL_LESSON_AI_PER_ACCOUNT", 30), 10 * 60)
# Время занятия: клиент шлёт раз в 15 секунд, то есть около 40 за 10 минут с вкладки.
LESSON_TIME_PER_ACCOUNT = Limit("lesson_time:acct", _env_int("RL_LESSON_TIME_PER_ACCOUNT", 300), 10 * 60)
# Обратная связь: защита от спама — 10 сообщений в час на аккаунт, 30 на IP.
FEEDBACK_PER_ACCOUNT = Limit("feedback:acct", _env_int("RL_FEEDBACK_PER_ACCOUNT", 10), 60 * 60)
FEEDBACK_PER_IP = Limit("feedback:ip", _env_int("RL_FEEDBACK_PER_IP", 30), 60 * 60)


def client_ip(request: Request) -> str:
    header = os.getenv("TRUSTED_CLIENT_IP_HEADER", "").strip()
    if header:
        raw = request.headers.get(header, "")
        if raw:
            candidate = raw.split(",")[-1].strip()
            if candidate:
                return candidate[:64]
    return request.client.host if request.client else "unknown"


def _key(limit: Limit, identifier: str) -> str:
    return f"{PREFIX}{limit.scope}:{identifier.strip().lower()[:320]}"


def check(request: Request, checks: Iterable[tuple]) -> None:
    """
    checks: (Limit, identifier) pairs. Every counter is incremented; if any is
    over its limit the request is rejected with 429 and Retry-After.
    """
    client = cache.get_client()
    retry_after: Optional[int] = None
    exceeded_scope = None
    for limit, identifier in checks:
        key = _key(limit, identifier)
        count = client.incr(key)
        # EXPIRE — отдельная команда и может потеряться (таймаут, перезапуск).
        # Ключ без срока (ttl == -1) блокировал бы навсегда — ставим заново.
        if count == 1 or client.ttl(key) == -1:
            client.expire(key, limit.window_seconds)
        if count > limit.limit:
            ttl = client.ttl(key)
            ttl = ttl if ttl and ttl > 0 else limit.window_seconds
            retry_after = max(retry_after or 0, ttl)
            exceeded_scope = limit.scope

    if retry_after is not None:
        logger.warning(
            "rate_limit_exceeded scope=%s ip=%r path=%s",
            exceeded_scope, client_ip(request), request.url.path,
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Слишком много попыток. Попробуйте позже.",
            headers={"Retry-After": str(retry_after)},
        )


def reset(limit: Limit, identifier: str) -> None:
    cache.get_client().delete(_key(limit, identifier))
