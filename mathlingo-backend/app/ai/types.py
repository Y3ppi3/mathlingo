"""
Общие типы AI Gateway. Бизнес-логика MathLingo знает только их: запрос,
ответ, ошибку провайдера и возможности модели. Конкретные протоколы
провайдеров живут в app/ai/providers/*.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


@dataclass
class ChatMessage:
    role: str  # "user" | "assistant"
    content: str


@dataclass
class ChatRequest:
    messages: List[ChatMessage]
    system: Optional[str] = None
    max_tokens: int = 1024
    temperature: Optional[float] = None
    # Структурированный ответ: JSON Schema (если провайдер умеет) или просто
    # «верни JSON». Результат в любом случае валидирует вызывающий код —
    # заявления провайдера о совместимости не считаются проверкой.
    json_schema: Optional[Dict[str, Any]] = None
    json_mode: bool = False
    timeout_s: float = 30.0
    # False — просить провайдера отвечать без «размышлений»: коротким подсказкам
    # они не нужны и могут съесть весь лимит вывода.
    thinking: Optional[bool] = None


@dataclass
class Usage:
    """Только то, что вернул провайдер. None — провайдер не сообщил; оценку
    вместо него не подставляем."""
    input_tokens: Optional[int] = None
    output_tokens: Optional[int] = None

    @property
    def reported(self) -> bool:
        return self.input_tokens is not None or self.output_tokens is not None


@dataclass
class ChatResult:
    text: str
    model: str
    usage: Usage = field(default_factory=Usage)
    finish_reason: Optional[str] = None


@dataclass
class Capabilities:
    """Что умеет протокол подключения. Отдельная модель может уметь меньше —
    это уточняется в реестре моделей вручную."""
    chat: bool = True
    streaming: bool = False
    json_mode: bool = False
    json_schema: bool = False
    system_prompt: bool = True
    list_models: bool = False
    usage: bool = True

    def as_dict(self) -> Dict[str, bool]:
        return dict(self.__dict__)


# Классы ошибок: от них зависит повтор, переключение и circuit breaker.
RETRYABLE = {"rate_limit", "server", "timeout", "unavailable"}


class ProviderError(Exception):
    """
    kind: auth | permission | model_unavailable | rate_limit | quota | server |
          timeout | unavailable (сеть) | tls | bad_response | bad_request |
          config | cancelled | blocked — подписи в KIND_LABELS
    message уже очищен от секретов (см. app/ai/redact.py) — его можно писать
    в журнал и показывать администратору.
    """

    def __init__(self, kind: str, message: str, status: Optional[int] = None,
                 retry_after: Optional[float] = None):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.status = status
        self.retry_after = retry_after

    @property
    def retryable(self) -> bool:
        return self.kind in RETRYABLE

    def __repr__(self) -> str:  # без секретов по построению
        return f"ProviderError({self.kind!r}, status={self.status})"


# Маркеры в теле ответа — только из официальной документации провайдеров
# (docs/AI_GATEWAY.md, «Классификация ошибок»). Сопоставляются в нижнем регистре.
QUOTA_MARKERS = (
    "insufficient_quota",               # OpenAI: 429, исчерпан баланс/квота аккаунта
    "enforced_spend_limit_reached",     # Anthropic: 429, достигнут месячный лимит расходов
    "credit balance is too low",        # Anthropic: 400, нет кредитов
    "insufficient balance",             # DeepSeek: 402
)
AUTH_MARKERS = ("api key not valid", "api_key_invalid", "invalid api key", "invalid_api_key")
MODEL_MARKERS = ("model_not_found", "does not exist", "unknown model", "no such model")

# Человекочитаемые классы — для проверки подключения и журнала.
KIND_LABELS = {
    "auth": "Неверный или отозванный ключ",
    "permission": "Ключу не хватает прав на ресурс",
    "model_unavailable": "Модель недоступна или не найдена",
    "rate_limit": "Превышен лимит частоты запросов провайдера",
    "quota": "Исчерпан баланс, квота или лимит расходов аккаунта",
    "server": "Ошибка на стороне провайдера",
    "timeout": "Превышено время ожидания",
    "unavailable": "Сеть: провайдер недоступен",
    "tls": "Ошибка TLS (сертификат или рукопожатие)",
    "config": "Ошибка настройки подключения",
    "bad_request": "Провайдер отклонил запрос",
    "bad_response": "Некорректный ответ провайдера",
    "blocked": "Адрес запрещён политикой безопасности",
    "cancelled": "Отменено",
}


def classify_status(status: int, body: str = "") -> str:
    b = (body or "").lower()
    if any(m in b for m in QUOTA_MARKERS) and status in (400, 402, 403, 429):
        return "quota"
    if status == 401:
        return "auth"
    if status == 403:
        return "permission"
    if status == 404 or (status == 400 and any(m in b for m in MODEL_MARKERS)):
        return "model_unavailable"
    if status == 400 and any(m in b for m in AUTH_MARKERS):
        return "auth"
    if status == 429:
        return "rate_limit"
    if status == 402:  # нет баланса/кредитов (DeepSeek, OpenRouter, Anthropic billing_error)
        return "quota"
    if status in (408, 504):
        return "timeout"
    if status >= 500:  # включая 529 (overloaded) у Anthropic
        return "server"
    return "bad_request"


def transport_kind(exc: BaseException) -> str:
    """tls — сбой проверки сертификата/рукопожатия; иначе unavailable (сеть)."""
    import ssl
    seen = 0
    e: Optional[BaseException] = exc
    while e is not None and seen < 8:
        if isinstance(e, ssl.SSLError) or "CERTIFICATE_VERIFY_FAILED" in str(e) or "SSL:" in str(e):
            return "tls"
        e = e.__cause__ or e.__context__
        seen += 1
    return "unavailable"
