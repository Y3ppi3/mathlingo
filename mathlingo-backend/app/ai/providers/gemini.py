"""
Google Gemini, нативный API generateContent. Совместимый с OpenAI режим
Google помечает как бету и не описывает в нём usage, поэтому для честного
учёта токенов используется нативный (usageMetadata).

Ключ передаётся заголовком x-goog-api-key, а не в URL: адрес запроса
попадает в тексты ошибок httpx, а заголовок — нет.
"""
from __future__ import annotations

import threading
from typing import Any, Dict, Iterator, List, Optional
from urllib.parse import quote

from app.ai.providers.base import ProviderAdapter, StreamItem, as_int
from app.ai.types import ChatRequest, ChatResult, ProviderError, Usage


class GeminiAdapter(ProviderAdapter):

    def _headers(self) -> Dict[str, str]:
        key = self.ctx.secrets.get("api_key")
        if not key:
            raise ProviderError("config", "Не задан API-ключ")
        return {"x-goog-api-key": key, "Content-Type": "application/json"}

    @staticmethod
    def _model_path(model: str) -> str:
        name = model if model.startswith("models/") else f"models/{model}"
        return quote(name, safe="/-._")

    def _body(self, req: ChatRequest) -> Dict[str, Any]:
        contents = [{"role": "model" if m.role == "assistant" else "user", "parts": [{"text": m.content}]}
                    for m in req.messages]
        gen: Dict[str, Any] = {"maxOutputTokens": req.max_tokens}
        if req.temperature is not None:
            gen["temperature"] = req.temperature
        if req.json_schema:
            gen["responseMimeType"] = "application/json"
            gen["responseJsonSchema"] = req.json_schema
        elif req.json_mode:
            gen["responseMimeType"] = "application/json"
        body: Dict[str, Any] = {"contents": contents, "generationConfig": gen}
        if req.system:
            body["systemInstruction"] = {"parts": [{"text": req.system}]}
        return body

    @staticmethod
    def _parse(data: Dict[str, Any]) -> tuple[str, Optional[str]]:
        cands = data.get("candidates") or []
        if not cands:
            return "", None
        c = cands[0] or {}
        parts = ((c.get("content") or {}).get("parts")) or []
        return "".join(p.get("text", "") for p in parts if isinstance(p, dict)), c.get("finishReason")

    @staticmethod
    def _usage(data: Dict[str, Any]) -> Usage:
        u = data.get("usageMetadata") or {}
        return Usage(as_int(u.get("promptTokenCount")), as_int(u.get("candidatesTokenCount")))

    def chat(self, req: ChatRequest, model: str) -> ChatResult:
        data = self._request("POST", self._url(f"{self._model_path(model)}:generateContent"),
                             headers=self._headers(), json_body=self._body(req), timeout=req.timeout_s)
        if not isinstance(data, dict):
            raise self._err("bad_response", "Неожиданный ответ")
        text, finish = self._parse(data)
        if not data.get("candidates"):
            raise self._err("bad_response", "Ответ без candidates (возможно, заблокирован фильтром)")
        return ChatResult(text=text, model=model, usage=self._usage(data), finish_reason=finish)

    def stream(self, req: ChatRequest, model: str, cancel: Optional[threading.Event] = None) -> Iterator[StreamItem]:
        parts: List[str] = []
        usage = Usage()
        finish = None
        url = self._url(f"{self._model_path(model)}:streamGenerateContent") + "?alt=sse"
        for ev in self._sse(url, headers=self._headers(), json_body=self._body(req), timeout=req.timeout_s, cancel=cancel):
            text, f = self._parse(ev)
            if text:
                parts.append(text)
                yield text
            finish = f or finish
            if ev.get("usageMetadata"):
                usage = self._usage(ev)
        yield ChatResult(text="".join(parts), model=model, usage=usage, finish_reason=finish)

    def list_models(self) -> List[Dict[str, Any]]:
        data = self._request("GET", self._url("models"), headers=self._headers(), timeout=15)
        items = data.get("models") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise self._err("bad_response", "Неожиданный формат списка моделей")
        out = []
        for m in items:
            if isinstance(m, dict) and isinstance(m.get("name"), str):
                out.append({"id": m["name"].removeprefix("models/"), "display_name": m.get("displayName") or m["name"],
                            "context_window": as_int(m.get("inputTokenLimit")),
                            "max_output_tokens": as_int(m.get("outputTokenLimit"))})
        return out
