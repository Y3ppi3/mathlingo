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
from abc import ABC, abstractmethod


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


def default_provider() -> EmailProvider:
    from app.config import IS_LOCAL

    return MockEmailProvider() if IS_LOCAL else UnconfiguredEmailProvider()
