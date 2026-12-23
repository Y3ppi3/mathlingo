"""
OpenAI-совместимый протокол: POST {base}/chat/completions, SSE до [DONE].
Обслуживает OpenAI, DeepSeek, xAI, Mistral, Qwen (compatible-mode), YandexGPT
(совместимый режим), OpenRouter, Ollama, LM Studio, vLLM и «свой» сервер.
Различия провайдеров — параметры ProviderSpec, а не отдельные классы.
"""
from __future__ import annotations

import threading
from typing import Any, Dict, Iterator, List, Optional

from app.ai.providers.base import ProviderAdapter, StreamItem, as_int
from app.ai.types import ChatRequest, ChatResult, ProviderError, Usage


class OpenAICompatAdapter(ProviderAdapter):

    def _headers(self) -> Dict[str, str]:
        h = {"Content-Type": "application/json", "Accept": "application/json"}
        key = self.ctx.secrets.get("api_key") or self.ctx.secrets.get("access_token")
        auth = self.ctx.spec.auth
        if key:
            h["Authorization"] = f"Api-Key {key}" if auth == "api-key" else f"Bearer {key}"
        elif auth not in ("none",) and not self.ctx.spec.local and not self.ctx.spec.custom_url:
            raise ProviderError("config", "Не задан ключ доступа")
        if self.ctx.spec.key == "yandex":
            h["OpenAI-Project"] = self.ctx.params.get("folder_id", "")
        return h

    def _model_id(self, model: str) -> str:
        if self.ctx.spec.key == "yandex" and not model.startswith("gpt://"):
            return f"gpt://{self.ctx.params.get('folder_id', '')}/{model}"
        return model

    def _body(self, req: ChatRequest, model: str, stream: bool) -> Dict[str, Any]:
        messages: List[Dict[str, str]] = []
        system = req.system or ""
        if (req.json_mode or req.json_schema) and self.ctx.spec.key == "deepseek" and "json" not in system.lower():
            # DeepSeek требует слово «JSON» в промпте для json_object.
            system = (system + "\n\nОтветь в формате JSON.").strip()
        if system:
            messages.append({"role": "system", "content": system})
        messages += [{"role": m.role, "content": m.content} for m in req.messages]
        body: Dict[str, Any] = {"model": self._model_id(model), "messages": messages,
                                self.ctx.spec.max_tokens_field: req.max_tokens}
        if req.temperature is not None:
            body["temperature"] = req.temperature
        if req.json_schema and self.ctx.spec.json_schema:
            body["response_format"] = {"type": "json_schema",
                                       "json_schema": {"name": "result", "schema": req.json_schema, "strict": True}}
        elif (req.json_mode or req.json_schema) and self.ctx.spec.json_object:
            body["response_format"] = {"type": "json_object"}
        if req.thinking is False:
            # DeepSeek и новые Qwen по умолчанию «размышляют» (docs/AI_PROVIDERS.md).
            if self.ctx.spec.key == "deepseek":
                body["thinking"] = {"type": "disabled"}
            elif self.ctx.spec.key == "qwen":
                body["enable_thinking"] = False
        if stream:
            body["stream"] = True
            # include_usage — только там, где он подтверждён документацией.
            if self.ctx.spec.key in ("openai", "deepseek", "qwen", "xai", "ollama"):
                body["stream_options"] = {"include_usage": True}
        return body

    @staticmethod
    def _usage(data: Dict[str, Any]) -> Usage:
        u = data.get("usage") or {}
        if not isinstance(u, dict):
            return Usage()
        return Usage(as_int(u.get("prompt_tokens")), as_int(u.get("completion_tokens")))

    def chat(self, req: ChatRequest, model: str) -> ChatResult:
        data = self._request("POST", self._url("chat/completions"), headers=self._headers(),
                             json_body=self._body(req, model, False), timeout=req.timeout_s)
        if isinstance(data, dict) and data.get("error"):
            raise self._err("bad_response", f"Ошибка провайдера: {data.get('error')}")
        try:
            choice = data["choices"][0]
            text = choice["message"].get("content") or ""
        except (KeyError, IndexError, TypeError, AttributeError):
            raise self._err("bad_response", "В ответе нет choices[0].message")
        if not isinstance(text, str):
            raise self._err("bad_response", "content ответа — не строка")
        return ChatResult(text=text, model=str(data.get("model") or model), usage=self._usage(data),
                          finish_reason=choice.get("finish_reason"))

    def stream(self, req: ChatRequest, model: str, cancel: Optional[threading.Event] = None) -> Iterator[StreamItem]:
        parts: List[str] = []
        usage = Usage()
        finish = None
        used_model = model
        for event in self._sse(self._url("chat/completions"), headers=self._headers(),
                               json_body=self._body(req, model, True), timeout=req.timeout_s, cancel=cancel):
            if event.get("error"):  # OpenRouter: ошибка посреди потока при HTTP 200
                raise self._err("server", f"Ошибка в потоке: {event.get('error')}")
            used_model = str(event.get("model") or used_model)
            if event.get("usage"):
                usage = self._usage(event)
            for ch in event.get("choices") or []:
                delta = (ch.get("delta") or {}).get("content")
                if isinstance(delta, str) and delta:
                    parts.append(delta)
                    yield delta
                if ch.get("finish_reason"):
                    finish = ch.get("finish_reason")
        yield ChatResult(text="".join(parts), model=used_model, usage=usage, finish_reason=finish)

    def list_models(self) -> List[Dict[str, Any]]:
        if not self.ctx.spec.caps.list_models:
            return super().list_models()
        data = self._request("GET", self._url("models"), headers=self._headers(), timeout=15)
        items = data.get("data") if isinstance(data, dict) else data  # Mistral бывает голым массивом
        if not isinstance(items, list):
            raise self._err("bad_response", "Неожиданный формат списка моделей")
        out = []
        for m in items[:500]:
            if isinstance(m, dict) and isinstance(m.get("id"), str):
                out.append({"id": m["id"][:200], "display_name": str(m.get("name") or m["id"])[:200]})
        return out

    def test_connection(self) -> Dict[str, Any]:
        if self.ctx.spec.caps.list_models:
            return super().test_connection()
        # Без списка моделей бесплатной проверки нет — честно говорим об этом.
        return {"ok": None, "note": "Провайдер не даёт бесплатной проверки; используйте тест модели в «Тестировании»."}
