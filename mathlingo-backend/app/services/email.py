# app/services/email.py
"""
R4: провайдер-агностичный интерфейс отправки писем (forgot-password) —
по аналогии с app/services/ai_provider.py. Выбор реального email-
провайдера/SMTP — отдельное решение (см. docs/decisions/r2-ai-provider-
decision.md как прецедент оформления такого решения); password_reset.py
работает только через этот интерфейс, поэтому подключение реального
провайдера — новый класс здесь, а не переписывание бизнес-логики.
"""
import logging
import os
import smtplib
import ssl
from abc import ABC, abstractmethod
from email.message import EmailMessage
from typing import Optional

SMTP_TIMEOUT_S = 10
LOOPBACK = ("127.0.0.1", "localhost", "::1")


class EmailProvider(ABC):
    @abstractmethod
    def send(self, to: str, subject: str, body: str) -> None:
        raise NotImplementedError


class MockEmailProvider(EmailProvider):
    """
    Печатает письмо в консоль вместо реальной отправки. НЕ для продакшна —
    только чтобы forgot-password можно было полностью реализовать и
    протестировать до выбора реального провайдера. print(), а не logging: в
    проекте нет конфигурации логирования, и logger.info() молча терялся бы.
    Это единственное место, где print() уместен — вывод и есть результат
    работы заглушки. Отладочные print() из routes/ убраны 2026-08-23.
    """

    def send(self, to: str, subject: str, body: str) -> None:
        print(f"📧 MockEmailProvider: to={to} subject={subject}\n{body}", flush=True)


class UnconfiguredEmailProvider(EmailProvider):
    """
    Production stand-in until a real provider is chosen (SEC-007).

    The mock above prints the whole letter, reset link included, and the
    production image used to run it: anyone with access to the hosting logs
    could reset any user's password. Here nothing is sent and the body never
    reaches the logs, only the fact that a letter was dropped.
    """

    def send(self, to: str, subject: str, body: str) -> None:
        logging.getLogger("mathlingo.security").warning(
            "email_not_sent reason=no_provider_configured subject=%r", subject,
        )


class SmtpEmailProvider(EmailProvider):
    """Отправка через SMTP-сервер из окружения (docs/ROLES.md, «Письма»)."""

    # Отправка занимает секунды: сброс пароля уносит её в фоновый поток.
    background = True

    def __init__(self, host: str, port: int, sender: str, user: str = "", password: str = "",
                 security: str = "starttls"):
        self.host, self.port, self.sender = host, port, sender
        self.user, self.password, self.security = user, password, security

    def send(self, to: str, subject: str, body: str) -> None:
        message = EmailMessage()
        message["From"], message["To"], message["Subject"] = self.sender, to, subject
        message.set_content(body)
        context = ssl.create_default_context()
        if self.security == "ssl":
            server = smtplib.SMTP_SSL(self.host, self.port, timeout=SMTP_TIMEOUT_S, context=context)
        else:
            server = smtplib.SMTP(self.host, self.port, timeout=SMTP_TIMEOUT_S)
        with server:
            if self.security == "starttls":
                server.starttls(context=context)
            if self.user:
                server.login(self.user, self.password)
            server.send_message(message)


def smtp_provider() -> Optional[SmtpEmailProvider]:
    """Настроенный SMTP или None. Без шифрования — только сервер на этой же машине."""
    host, sender = os.getenv("SMTP_HOST", "").strip(), os.getenv("SMTP_FROM", "").strip()
    if not host or not sender:
        return None
    from app.config import IS_LOCAL

    # Без адреса сайта письма ушли бы со ссылками на localhost.
    if not IS_LOCAL and not os.getenv("FRONTEND_BASE_URL", "").strip():
        logging.getLogger("mathlingo.security").warning("smtp_disabled reason=no_frontend_base_url")
        return None
    security = os.getenv("SMTP_SECURITY", "").strip().lower() or "starttls"
    if security not in ("starttls", "ssl", "none") or (security == "none" and host not in LOOPBACK):
        logging.getLogger("mathlingo.security").warning("smtp_disabled reason=bad_security value=%r", security)
        return None
    try:
        port = int(os.getenv("SMTP_PORT", "") or (465 if security == "ssl" else 587))
    except ValueError:
        logging.getLogger("mathlingo.security").warning("smtp_disabled reason=bad_port")
        return None
    return SmtpEmailProvider(host, port, sender, os.getenv("SMTP_USER", ""), os.getenv("SMTP_PASSWORD", ""), security)


def email_configured() -> bool:
    return smtp_provider() is not None


def default_provider() -> EmailProvider:
    from app.config import IS_LOCAL

    configured = smtp_provider()
    if configured is not None:
        return configured
    return MockEmailProvider() if IS_LOCAL else UnconfiguredEmailProvider()
