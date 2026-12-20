"""
Anthropic Messages API (POST /v1/messages) поверх общего httpx-клиента.

Почему не официальный SDK: шлюзу нужен один транспорт для всех провайдеров —
с привязкой к проверенному IP (app/ai/netguard.py), без редиректов и с
тестовым MockTransport. Формат запроса — по справочнику Claude API:
заголовки x-api-key и anthropic-version: 2026-10-21; в этой версии
temperature/top_p/top_k запрещены, поэтому temperature не передаётся.
"""
from __future__ import annotations

import threading
from typing import Any, Dict, Iterator, List, Optional

from app.ai.providers.base import ProviderAdapter, StreamItem, as_int
from app.ai.types import ChatRequest, ChatResult, ProviderError, Usage

# Типы ошибок Anthropic (platform.claude.com/docs/en/api/errors) → классы шлюза.
# Нужны для ошибок посреди потока: там HTTP-статус уже 200.
STREAM_ERROR_KINDS = {
    "authentication_error": "auth", "permission_error": "permission", "not_found_error": "model_unavailable",
    "rate_limit_error": "rate_limit", "billing_error": "quota", "overloaded_error": "server",
    "api_error": "server", "timeout_error": "timeout", "invalid_request_error": "bad_request",
}

API_VERSION = "2026-10-21"


class AnthropicAdapter(ProviderAdapter):

    def _headers(self) -> Dict[str, str]:
        key = self.ctx.secrets.get("api_key")
        if not key:
            raise ProviderError("config", "Не задан API-ключ")
        return {"x-api-key": key, "anthropic-version": API_VERSION, "content-type": "application/json"}

    def _body(self, req: ChatRequest, model: str, stream: bool) -> Dict[str, Any]:
        body: Dict[str, Any] = {
            "model": model,
            "max_tokens": req.max_tokens,
            "messages": [{"role": m.role, "content": m.content} for m in req.messages],
        }
        if req.system:
            body["system"] = req.system
        if req.json_schema:
            body["output_config"] = {"format": {"type": "json_schema", "schema": req.json_schema}}
        if stream:
            body["stream"] = True
        return body

    def chat(self, req: ChatRequest, model: str) -> ChatResult:
        data = self._request("POST", self._url("messages"), headers=self._headers(),
                             json_body=self._body(req, model, False), timeout=req.timeout_s)
        if not isinstance(data, dict) or not isinstance(data.get("content"), list):
            raise self._err("bad_response", "В ответе нет content")
        if data.get("stop_reason") == "refusal":
            raise self._err("bad_response", "Модель отказалась отвечать (refusal)")
        text = "".join(b.get("text", "") for b in data["content"] if isinstance(b, dict) and b.get("type") == "text")
        u = data.get("usage") or {}
        return ChatResult(text=text, model=str(data.get("model") or model),
                          usage=Usage(as_int(u.get("input_tokens")), as_int(u.get("output_tokens"))),
                          finish_reason=data.get("stop_reason"))

    def stream(self, req: ChatRequest, model: str, cancel: Optional[threading.Event] = None) -> Iterator[StreamItem]:
        parts: List[str] = []
        inp = out = None
        finish = None
        used_model = model
        for ev in self._sse(self._url("messages"), headers=self._headers(), json_body=self._body(req, model, True),
                            timeout=req.timeout_s, cancel=cancel):
            t = ev.get("type")
            if t == "message_start":
                msg = ev.get("message") or {}
                used_model = str(msg.get("model") or used_model)
                inp = as_int((msg.get("usage") or {}).get("input_tokens"))
            elif t == "content_block_delta":
                d = ev.get("delta") or {}
                if d.get("type") == "text_delta" and isinstance(d.get("text"), str):
                    parts.append(d["text"])
                    yield d["text"]
            elif t == "message_delta":
                finish = (ev.get("delta") or {}).get("stop_reason") or finish
                out = as_int((ev.get("usage") or {}).get("output_tokens"))
            elif t == "error":
                err = ev.get("error") or {}
                kind = STREAM_ERROR_KINDS.get(str(err.get("type")), "bad_response")
                if (err.get("details") or {}).get("error_code") == "enforced_spend_limit_reached":
                    kind = "quota"
                raise self._err(kind, f"Ошибка в потоке: {err.get('type')}")
            elif t == "message_stop":
                break
        if finish == "refusal":
            raise self._err("bad_response", "Модель отказалась отвечать (refusal)")
        yield ChatResult(text="".join(parts), model=used_model, usage=Usage(inp, out), finish_reason=finish)

    def list_models(self) -> List[Dict[str, Any]]:
        data = self._request("GET", self._url("models"), headers=self._headers(), timeout=15)
        items = data.get("data") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise self._err("bad_response", "Неожиданный формат списка моделей")
        return [{"id": m["id"], "display_name": m.get("display_name") or m["id"],
                 "context_window": as_int(m.get("max_input_tokens")), "max_output_tokens": as_int(m.get("max_tokens"))}
                for m in items if isinstance(m, dict) and isinstance(m.get("id"), str)]
