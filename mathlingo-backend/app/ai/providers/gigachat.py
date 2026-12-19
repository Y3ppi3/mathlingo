"""
GigaChat: OAuth-обмен ключа авторизации на токен доступа, затем
OpenAI-подобный чат v1 (разбор ответа общий с openai_compat).

* Токен: POST https://ngw.devices.sberbank.ru:9443/api/v2/oauth,
  Authorization: Basic <ключ>, RqUID: uuid4, тело scope=...
  Ответ {access_token, expires_at (мс)}, токен живёт 30 минут.
* Кэш токена — в памяти процесса, ключ — uid подключения + отпечаток ключа;
  обновление за 60 с до истечения и один повтор при 401.
* JSON Schema передаётся как {"type": "json_schema", "schema": ...} (без
  обёртки json_schema, как в OpenAI); json_object GigaChat не поддерживает.
* TLS: нужен корневой сертификат НУЦ Минцифры (AI_GIGACHAT_CA_BUNDLE);
  проверка сертификата не отключается.
"""
from __future__ import annotations

import hashlib
import threading
import time
import uuid
from typing import Any, Dict, Iterator, Optional, Tuple

from app.ai.providers.base import StreamItem
from app.ai.providers.openai_compat import OpenAICompatAdapter
from app.ai.types import ChatRequest, ChatResult, ProviderError

OAUTH_URL = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth"
OAUTH_HOST = "ngw.devices.sberbank.ru"

_tokens: Dict[str, Tuple[str, float]] = {}
_lock = threading.Lock()


def _cache_key(uid: str, auth_key: str) -> str:
    return f"{uid}:{hashlib.sha256(auth_key.encode()).hexdigest()[:16]}"


def clear_token_cache() -> None:
    with _lock:
        _tokens.clear()


class GigaChatAdapter(OpenAICompatAdapter):

    def _token(self, force: bool = False) -> str:
        auth_key = self.ctx.secrets.get("authorization_key")
        if not auth_key:
            raise ProviderError("config", "Не задан ключ авторизации GigaChat")
        ck = _cache_key(self.ctx.connection_uid, auth_key)
        now = time.time()
        with _lock:
            cached = _tokens.get(ck)
        if cached and not force and cached[1] - 60 > now:
            return cached[0]
        data = self._request(
            "POST", OAUTH_URL,
            headers={"Authorization": f"Basic {auth_key}", "RqUID": str(uuid.uuid4()),
                     "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
            data={"scope": self.ctx.params.get("scope") or "GIGACHAT_API_PERS"}, timeout=15)
        token = data.get("access_token") if isinstance(data, dict) else None
        if not isinstance(token, str) or not token:
            raise self._err("auth", "Сервер авторизации GigaChat не вернул токен")
        expires = data.get("expires_at")
        try:
            exp = float(expires)
            exp = exp / 1000 if exp > 1e11 else exp  # схема — мс; старые примеры — секунды
        except (TypeError, ValueError):
            exp = now + 25 * 60
        self.ctx.secrets["access_token"] = token
        from app.ai.redact import register_secret
        register_secret(token)
        with _lock:
            _tokens[ck] = (token, exp)
        return token

    def _headers(self) -> Dict[str, str]:
        token = self.ctx.secrets.get("access_token") or self._token()
        return {"Content-Type": "application/json", "Accept": "application/json", "Authorization": f"Bearer {token}"}

    def _body(self, req: ChatRequest, model: str, stream: bool) -> Dict[str, Any]:
        body = super()._body(req.__class__(**{**req.__dict__, "json_schema": None, "json_mode": False}), model, stream)
        if req.json_schema:
            body["response_format"] = {"type": "json_schema", "schema": req.json_schema, "strict": True}
        return body

    def _with_refresh(self, fn):
        try:
            return fn()
        except ProviderError as e:
            if e.kind != "auth" or e.status != 401:
                raise
            self.ctx.secrets.pop("access_token", None)
            self._token(force=True)
            return fn()

    def chat(self, req: ChatRequest, model: str) -> ChatResult:
        return self._with_refresh(lambda: OpenAICompatAdapter.chat(self, req, model))

    def stream(self, req: ChatRequest, model: str, cancel: Optional[threading.Event] = None) -> Iterator[StreamItem]:
        self._headers()  # получить токен до начала потока
        yield from OpenAICompatAdapter.stream(self, req, model, cancel)

    def list_models(self):
        return self._with_refresh(lambda: OpenAICompatAdapter.list_models(self))
