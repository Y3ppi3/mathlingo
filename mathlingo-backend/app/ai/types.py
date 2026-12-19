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
    kind: auth | rate_limit | quota | server | timeout | unavailable |
          bad_response | bad_request | config | cancelled | blocked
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


def classify_status(status: int) -> str:
    if status in (401, 403):
        return "auth"
    if status == 429:
        return "rate_limit"
    if status == 402:  # нет баланса/кредитов (DeepSeek, OpenRouter)
        return "quota"
    if status in (408, 504):
        return "timeout"
    if status >= 500:  # включая 529 (overloaded) у Anthropic
        return "server"
    return "bad_request"
