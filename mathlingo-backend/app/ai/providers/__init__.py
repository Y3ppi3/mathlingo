"""
Фабрика адаптеров: из спецификации провайдера, параметров и расшифрованных
секретов строит адаптер поверх защищённого httpx-клиента (netguard).
"""
from __future__ import annotations

import os
import ssl
from typing import Dict, Optional
from urllib.parse import urlsplit

import httpx

from app.ai import netguard
from app.ai.providers.anthropic import AnthropicAdapter
from app.ai.providers.base import ConnContext, ProviderAdapter
from app.ai.providers.catalog import ProviderSpec, resolve_base_url
from app.ai.providers.gemini import GeminiAdapter
from app.ai.providers.gigachat import OAUTH_HOST, GigaChatAdapter
from app.ai.providers.mock import MockAdapter
from app.ai.providers.openai_compat import OpenAICompatAdapter
from app.ai.types import ProviderError

ADAPTERS = {
    "openai_compat": OpenAICompatAdapter,
    "anthropic": AnthropicAdapter,
    "gemini": GeminiAdapter,
    "gigachat": GigaChatAdapter,
    "mock": MockAdapter,
}


def _tls_verify(spec: ProviderSpec):
    """Проверка TLS всегда включена; для GigaChat можно добавить CA Минцифры."""
    if spec.key != "gigachat":
        return True
    path = os.getenv("AI_GIGACHAT_CA_BUNDLE", "").strip()
    if not path:
        return True
    if not os.path.isfile(path):
        raise ProviderError("config", "AI_GIGACHAT_CA_BUNDLE указывает на несуществующий файл")
    import certifi
    ctx = ssl.create_default_context(cafile=certifi.where())
    ctx.load_verify_locations(cafile=path)
    return ctx


def build_adapter(spec: ProviderSpec, params: Dict[str, str], secrets: Dict[str, str], *,
                  connection_uid: str = "", timeout: float = 30.0,
                  transport: Optional[httpx.BaseTransport] = None,
                  resolver: netguard.Resolver = netguard.system_resolver) -> ProviderAdapter:
    base_url = resolve_base_url(spec, params)
    if not base_url:
        raise ProviderError("config", "Не задан адрес API подключения")
    cls = ADAPTERS[spec.adapter]
    if spec.adapter == "mock":
        client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(599)))
        return cls(ConnContext(spec, base_url, client, dict(secrets), dict(params), connection_uid))

    if spec.custom_url:
        # Повторная проверка при каждом построении: allowlist мог измениться.
        netguard.check_custom_base_url(base_url, local=spec.local)
    host = (urlsplit(base_url).hostname or "").lower()
    hosts = {host}
    if spec.key == "gigachat":
        hosts.add(OAUTH_HOST)
    client = netguard.make_client(hosts, allow_private=spec.local, timeout=timeout,
                                  transport=transport, resolver=resolver, verify=_tls_verify(spec))
    return cls(ConnContext(spec, base_url, client, dict(secrets), dict(params), connection_uid))
