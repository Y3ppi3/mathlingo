"""
Каталог провайдеров: протокол, адрес API, поля настройки, возможности.

Адреса публичных провайдеров зашиты здесь — администратор выбирает регион из
списка, но не вводит URL (защита от SSRF и от утечки ключа на чужой хост).
Свой адрес вводится только у «custom»-провайдеров и проверяется по
allowlist'ам окружения (app/ai/netguard.py).

Факты о протоколах и источники — docs/AI_PROVIDERS.md (сверено 19.12.2026).
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional

from app.ai.types import Capabilities


@dataclass(frozen=True)
class FieldSpec:
    name: str
    label: str
    secret: bool = False
    required: bool = False
    help: str = ""
    choices: Optional[Dict[str, str]] = None  # value -> подпись
    pattern: Optional[str] = None  # проверка несекретных значений

    def as_dict(self) -> dict:
        return {"name": self.name, "label": self.label, "secret": self.secret, "required": self.required,
                "help": self.help, "choices": self.choices}


@dataclass(frozen=True)
class ProviderSpec:
    key: str
    label: str
    adapter: str  # openai_compat | anthropic | gemini | gigachat | mock
    base_url: Optional[str] = None  # фиксированный адрес; None — регион или свой адрес
    regions: Optional[Dict[str, str]] = None  # регион -> base_url
    custom_url: bool = False  # адрес вводится (только allowlist)
    local: bool = False  # локальный сервер: данные не покидают инфраструктуру
    fields: List[FieldSpec] = field(default_factory=list)
    caps: Capabilities = field(default_factory=Capabilities)
    max_tokens_field: str = "max_tokens"
    json_object: bool = False
    json_schema: bool = False
    auth: str = "bearer"  # bearer | api-key | none | x-api-key | x-goog-api-key | oauth
    docs_url: str = ""
    notes: str = ""
    test_only: bool = False

    @property
    def external(self) -> bool:
        """Отправляет ли подключение данные за пределы инфраструктуры."""
        return not self.local and not self.test_only

    def as_dict(self) -> dict:
        return {
            "key": self.key, "label": self.label, "adapter": self.adapter,
            "fixed_base_url": self.base_url, "regions": self.regions, "custom_url": self.custom_url,
            "local": self.local, "external": self.external, "fields": [f.as_dict() for f in self.fields],
            "capabilities": {**self.caps.as_dict(), "json_mode": self.json_object, "json_schema": self.json_schema},
            "docs_url": self.docs_url, "notes": self.notes, "test_only": self.test_only,
        }


API_KEY = FieldSpec("api_key", "API-ключ", secret=True, required=True,
                    help="Хранится в зашифрованном виде; после сохранения показываются только последние 4 символа.")
OPTIONAL_KEY = FieldSpec("api_key", "Ключ доступа (если включён на сервере)", secret=True,
                         help="Оставьте пустым, если сервер не требует ключа.")
BASE_URL = FieldSpec("base_url", "Адрес API", required=True,
                     help="Только из списка, разрешённого на сервере (AI_LOCAL_ENDPOINTS / AI_ALLOWED_CUSTOM_HOSTS).")

_ID = r"^[A-Za-z0-9._-]{1,128}$"

PROVIDERS: Dict[str, ProviderSpec] = {}


def _add(spec: ProviderSpec) -> None:
    PROVIDERS[spec.key] = spec


_STREAM = Capabilities(streaming=True, list_models=True)

_add(ProviderSpec(
    "openai", "OpenAI", "openai_compat", base_url="https://api.openai.com/v1", fields=[API_KEY],
    caps=_STREAM, max_tokens_field="max_completion_tokens", json_object=True, json_schema=True,
    docs_url="https://developers.openai.com/api/reference/resources/chat"))
_add(ProviderSpec(
    "anthropic", "Anthropic (Claude)", "anthropic", base_url="https://api.anthropic.com/v1", fields=[API_KEY],
    caps=_STREAM, json_schema=True, auth="x-api-key",
    docs_url="https://platform.claude.com/docs/en/api/messages"))
_add(ProviderSpec(
    "deepseek", "DeepSeek", "openai_compat", base_url="https://api.deepseek.com", fields=[API_KEY],
    caps=_STREAM, json_object=True, docs_url="https://api-docs.deepseek.com/",
    notes="JSON-режим требует слова «JSON» в промпте; шлюз добавляет его сам."))
_add(ProviderSpec(
    "gemini", "Google Gemini", "gemini", base_url="https://generativelanguage.googleapis.com/v1beta",
    fields=[API_KEY], caps=_STREAM, json_schema=True, json_object=True, auth="x-goog-api-key",
    docs_url="https://aistudio.google.com/api-reference/generate-content"))
_add(ProviderSpec(
    "xai", "xAI (Grok)", "openai_compat",
    regions={"default": "https://api.grok.com/v1", "legacy": "https://api.x.ai/v1"},
    fields=[API_KEY, FieldSpec("region", "Адрес API", choices={"default": "api.grok.com (текущий)", "legacy": "api.x.ai (прежний)"})],
    caps=Capabilities(streaming=True, list_models=False), max_tokens_field="max_completion_tokens",
    docs_url="https://docs.grok.com/developers/rest-api-reference/inference/chat-completions",
    notes="Типы response_format в документации не названы — JSON-режим выключен."))
_add(ProviderSpec(
    "mistral", "Mistral AI", "openai_compat", base_url="https://api.mistral.ai/v1", fields=[API_KEY],
    caps=_STREAM, json_object=True, json_schema=True, docs_url="https://docs.mistral.ai/api/endpoint/chat"))
_DASHSCOPE_REGIONS = {
    "intl": "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    "cn": "https://dashscope.aliyuncs.com/compatible-mode/v1",
}
_DASHSCOPE_WS_REGIONS = {"ap-southeast-1": "Сингапур", "cn-beijing": "Пекин", "us-east-1": "США (Вирджиния)",
                         "eu-central-1": "Франкфурт", "ap-northeast-1": "Токио", "cn-hongkong": "Гонконг"}
_add(ProviderSpec(
    "qwen", "Qwen (Alibaba Model Studio / DashScope)", "openai_compat", regions=_DASHSCOPE_REGIONS,
    fields=[API_KEY,
            FieldSpec("region", "Регион", required=True,
                      choices={"intl": "Международный (Сингапур)", "cn": "Китай (Пекин)",
                               **{f"ws:{k}": f"Рабочее пространство — {v}" for k, v in _DASHSCOPE_WS_REGIONS.items()}},
                      help="Ключ DashScope привязан к региону."),
            FieldSpec("workspace_id", "ID рабочего пространства", pattern=r"^[A-Za-z0-9-]{1,64}$",
                      help="Нужен только для регионов «Рабочее пространство».")],
    caps=Capabilities(streaming=True, list_models=False),
    docs_url="https://www.alibabacloud.com/help/en/model-studio/regions/",
    notes="response_format и список моделей в совместимом режиме не подтверждены документацией."))
_add(ProviderSpec(
    "yandex", "YandexGPT (Yandex AI Studio)", "openai_compat", base_url="https://ai.api.cloud.yandex.net/v1",
    fields=[FieldSpec("api_key", "API-ключ сервисного аккаунта", secret=True, required=True),
            FieldSpec("folder_id", "ID каталога (folder)", required=True, pattern=r"^[A-Za-z0-9]{1,64}$",
                      help="Модель указывается как имя (yandexgpt-5.1); шлюз сам строит gpt://<folder>/<model>.")],
    caps=Capabilities(streaming=True, list_models=False), json_schema=True, auth="api-key",
    docs_url="https://aistudio.yandex.ru/docs/en/ai-studio/operations/generation/completions-structured.html"))
_add(ProviderSpec(
    "gigachat", "GigaChat (Сбер)", "gigachat", base_url="https://api.giga.chat/v1",
    fields=[FieldSpec("authorization_key", "Ключ авторизации (Base64 Client ID:Client Secret)", secret=True, required=True),
            FieldSpec("scope", "Версия API (scope)", required=True,
                      choices={"GIGACHAT_API_PERS": "Физическое лицо", "GIGACHAT_API_B2B": "ИП/юрлицо (пакеты)",
                               "GIGACHAT_API_CORP": "ИП/юрлицо (pay-as-you-go)"})],
    caps=_STREAM, json_schema=True, auth="oauth",
    docs_url="https://developers.sber.ru/docs/ru/gigachat/api/reference/rest/post-token",
    notes="Нужен корневой сертификат НУЦ Минцифры: путь к PEM в AI_GIGACHAT_CA_BUNDLE."))
_add(ProviderSpec(
    "openrouter", "OpenRouter", "openai_compat", base_url="https://openrouter.ai/api/v1", fields=[API_KEY],
    caps=_STREAM, json_object=True, json_schema=True,
    docs_url="https://openrouter.ai/docs/api/reference/overview",
    notes="Агрегатор: запрос уходит выбранному OpenRouter провайдеру модели."))
for key, label, default_port, json_ok in (("ollama", "Ollama (локально)", 11434, True),
                                          ("lmstudio", "LM Studio (локально)", 1234, False),
                                          ("vllm", "vLLM (локально)", 8000, True)):
    _add(ProviderSpec(
        key, label, "openai_compat", custom_url=True, local=True, fields=[BASE_URL, OPTIONAL_KEY],
        caps=Capabilities(streaming=True, list_models=True, usage=True), json_object=json_ok,
        auth="bearer", docs_url={"ollama": "https://docs.ollama.com/api/openai-compatibility",
                                 "lmstudio": "https://lmstudio.ai/docs/developer/openai-compat",
                                 "vllm": "https://docs.vllm.ai/en/latest/serving/online_serving/openai_compatible_server/"}[key],
        notes=f"Обычный адрес: http://localhost:{default_port}/v1. Хост должен быть в AI_LOCAL_ENDPOINTS."))
_add(ProviderSpec(
    "openai_compatible", "Свой OpenAI-совместимый API", "openai_compat", custom_url=True,
    fields=[BASE_URL, OPTIONAL_KEY], caps=Capabilities(streaming=True, list_models=True),
    notes="Только https и только хосты из AI_ALLOWED_CUSTOM_HOSTS. JSON-режим выключен: возможности неизвестны."))
_add(ProviderSpec(
    "mock", "Тестовый адаптер (без сети)", "mock", base_url="mock://local", fields=[
        FieldSpec("behavior", "Поведение", choices={"ok": "отвечает", "fail_500": "ошибка 500", "rate_limit": "429",
                                                     "timeout": "таймаут", "bad_json": "некорректный ответ", "auth": "401"})],
    caps=Capabilities(streaming=True, list_models=True), json_object=True, json_schema=True, auth="none",
    test_only=True, notes="Детерминированные ответы для проверки маршрутизации. Не реальная модель."))


def mock_allowed() -> bool:
    from app.config import IS_LOCAL
    return IS_LOCAL or os.getenv("AI_ALLOW_MOCK_PROVIDER", "").lower() in ("1", "true", "yes")


def visible_providers() -> List[ProviderSpec]:
    return [p for p in PROVIDERS.values() if not p.test_only or mock_allowed()]


def get(key: str) -> Optional[ProviderSpec]:
    spec = PROVIDERS.get(key)
    if spec and spec.test_only and not mock_allowed():
        return None
    return spec


def resolve_base_url(spec: ProviderSpec, params: Dict[str, str]) -> Optional[str]:
    """Адрес API подключения. Для custom — то, что прошло проверку при сохранении."""
    if spec.custom_url:
        return (params.get("base_url") or "").rstrip("/") or None
    if spec.base_url:
        return spec.base_url
    region = params.get("region") or next(iter(spec.regions or {}), None)
    if spec.key == "qwen" and region and region.startswith("ws:"):
        ws = params.get("workspace_id") or ""
        reg = region[3:]
        if reg not in _DASHSCOPE_WS_REGIONS or not re.fullmatch(r"[A-Za-z0-9-]{1,64}", ws):
            return None
        return f"https://{ws}.{reg}.maas.aliyuncs.com/compatible-mode/v1"
    return (spec.regions or {}).get(region or "")


def validate_params(spec: ProviderSpec, params: Dict[str, str]) -> List[str]:
    errors = []
    for f in spec.fields:
        if f.secret or f.name == "base_url":
            continue
        v = params.get(f.name)
        if f.required and not v:
            errors.append(f"Поле «{f.label}» обязательно")
        if v and f.choices and v not in f.choices:
            errors.append(f"Недопустимое значение поля «{f.label}»")
        if v and f.pattern and not re.fullmatch(f.pattern, v):
            errors.append(f"Поле «{f.label}» в неверном формате")
    if not spec.custom_url and resolve_base_url(spec, params) is None:
        errors.append("Не удалось определить адрес API по выбранному региону")
    return errors
