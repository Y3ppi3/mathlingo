"""
Тестовый адаптер без сети. Детерминированные ответы для проверки
маршрутизации, лимитов, fallback и интерфейса. Это НЕ модель: ответы
помечены префиксом «[тест]», а в журнале провайдер виден как mock.
Включается только в local/тестах или явным AI_ALLOW_MOCK_PROVIDER=true.
"""
from __future__ import annotations

import hashlib
import json
import random
import threading
from typing import Any, Dict, Iterator, List, Optional

from app.ai.providers.base import ProviderAdapter, StreamItem
from app.ai.types import ChatRequest, ChatResult, ProviderError, Usage

MOCK_MODELS = [{"id": "mock-small", "display_name": "Тестовая модель (small)"},
               {"id": "mock-large", "display_name": "Тестовая модель (large)"}]


def _seed(req: ChatRequest) -> int:
    raw = (req.system or "") + "|".join(m.content for m in req.messages)
    return int(hashlib.sha256(raw.encode()).hexdigest()[:8], 16)


def _fake_task(rng: random.Random) -> Dict[str, Any]:
    a, b = rng.randint(2, 40), rng.randint(2, 40)
    return {"title": f"Сумма {a} и {b}", "statement": f"Вычислите {a} + {b}.", "answer": str(a + b),
            "check_expression": f"{a}+{b}", "answer_type": "single_answer", "options": None,
            "hints": ["Сложите десятки, потом единицы."], "explanation": f"{a} + {b} = {a + b}"}


def _from_schema(schema: Dict[str, Any], rng: random.Random, name: str = "") -> Any:
    t = schema.get("type")
    if "enum" in schema:
        return schema["enum"][0]
    if isinstance(t, list):  # составной тип, например ["array", "null"]: необязательное — null
        if "null" in t:
            return None
        return _from_schema({**schema, "type": t[0]}, rng, name)
    if t == "object":
        props = schema.get("properties") or {}
        if {"statement", "answer"} <= set(props):
            task = _fake_task(rng)
            return {k: task.get(k, _from_schema(v, rng, k)) for k, v in props.items()}
        if {"content", "correct_answer"} <= set(props):
            # Черновик Content Studio (GatewayAIProvider.SCHEMA): согласованная задача,
            # которая проходит проверки конвейера (ответ сходится с выражением).
            task = _fake_task(rng)
            draft = {"title": f"[тест] {task['title']}", "content": f"<p>[тест] {task['statement']}</p>",
                     "correct_answer": task["answer"]}
            return {k: draft.get(k, task.get(k, _from_schema(v, rng, k))) for k, v in props.items()}
        return {k: _from_schema(v, rng, k) for k, v in props.items()}
    if t == "array":
        n = max(1, int(schema.get("minItems") or 1))
        return [_from_schema(schema.get("items") or {}, rng, name) for _ in range(n)]
    if t == "integer":
        return rng.randint(1, 9)
    if t == "number":
        return float(rng.randint(1, 9))
    if t == "boolean":
        return True
    return f"[тест] {name or 'значение'}"


class MockAdapter(ProviderAdapter):

    def _behavior(self) -> str:
        return self.ctx.params.get("behavior") or "ok"

    def _fail(self) -> None:
        b = self._behavior()
        if b == "fail_500":
            raise ProviderError("server", "HTTP 500: тестовая ошибка сервера", 500)
        if b == "rate_limit":
            raise ProviderError("rate_limit", "HTTP 429: тестовое ограничение частоты", 429, retry_after=0.0)
        if b == "timeout":
            raise ProviderError("timeout", "Превышено время ожидания (тест)")
        if b == "auth":
            raise ProviderError("auth", "HTTP 401: неверный ключ (тест)", 401)

    def chat(self, req: ChatRequest, model: str) -> ChatResult:
        self._fail()
        rng = random.Random(_seed(req))
        if self._behavior() == "bad_json":
            text = "{не json"
        elif req.json_schema:
            text = json.dumps(_from_schema(req.json_schema, rng), ensure_ascii=False)
        elif req.json_mode:
            text = json.dumps({"text": "[тест] ответ"}, ensure_ascii=False)
        else:
            last = req.messages[-1].content if req.messages else ""
            text = f"[тест] Подсказка: перечитай условие и выдели, что известно и что нужно найти. (запрос {len(last)} симв.)"
        inp = sum(len(m.content) for m in req.messages) // 4 + len(req.system or "") // 4
        return ChatResult(text=text, model=model, usage=Usage(inp, max(1, len(text) // 4)), finish_reason="stop")

    def stream(self, req: ChatRequest, model: str, cancel: Optional[threading.Event] = None) -> Iterator[StreamItem]:
        result = self.chat(req, model)
        for i in range(0, len(result.text), 16):
            if cancel is not None and cancel.is_set():
                raise ProviderError("cancelled", "Запрос отменён")
            yield result.text[i:i + 16]
        yield result

    def list_models(self) -> List[Dict[str, Any]]:
        self._fail()
        return list(MOCK_MODELS)
