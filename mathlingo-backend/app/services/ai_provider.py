"""
R2 task 5: провайдер-агностичный интерфейс генерации заданий. Выбор
реального AI-провайдера и политика передачи данных — decision gate,
НЕ принят (см. docs/roadmap/product-technical-plan.md, R2 §7): конвейер
(app/services/ai_pipeline.py) работает только через этот интерфейс и
никогда не завязан на конкретного провайдера напрямую, поэтому подключение
реального провайдера после решения — это новый класс здесь, а не
переписывание пайплайна.
"""
import random
from abc import ABC, abstractmethod
from typing import Any, Dict


class AIProviderClient(ABC):
    @abstractmethod
    def generate(self, prompt_text: str, task_type: str, level: str) -> Dict[str, Any]:
        """
        Возвращает сырой draft: title/content/answer_type/options?/correct_answer.
        Намеренно НЕ валидирует и НЕ санитизирует — это отдельные стадии
        конвейера, не ответственность провайдера.
        """
        raise NotImplementedError


class MockAIProvider(AIProviderClient):
    """
    Детерминированно-случайная генерация простых арифметических заданий —
    достаточно, чтобы конвейер (validation/sanitization/deterministic
    check/critic) было на чём реально проверить, без реального AI. НЕ
    предназначен для продакшна — только для отработки конвейера до
    закрытия decision gate по провайдеру.
    """

    def generate(self, prompt_text: str, task_type: str, level: str) -> Dict[str, Any]:
        a = random.randint(2, 20)
        b = random.randint(2, 20)
        correct_sum = a + b

        if task_type == "multiple_choice":
            distractors = {correct_sum + 1, correct_sum - 1, correct_sum + 2}
            distractors.discard(correct_sum)
            options = [str(correct_sum)] + [str(d) for d in list(distractors)[:2]]
            random.shuffle(options)
            return {
                "title": f"Чему равно {a} + {b}?",
                "content": f"<p>Найдите значение выражения: {a} + {b}</p>",
                "answer_type": "multiple_choice",
                "options": options,
                "correct_answer": str(options.index(str(correct_sum))),
            }

        return {
            "title": f"Чему равно {a} + {b}?",
            "content": f"<p>Найдите значение выражения: {a} + {b}</p>",
            "answer_type": "single_answer",
            "options": None,
            "correct_answer": str(correct_sum),
        }


class GatewayAIProvider(AIProviderClient):
    """
    Генерация через AI-шлюз (app/ai/gateway.py): назначение
    exercise_generation, системный промпт — из реестра (content.exercise) с
    серверными правилами. Ответ модели — недоверенные данные: берём только
    ожидаемые поля, дальше их проверяют стадии конвейера.
    """

    SCHEMA = {
        "type": "object",
        "properties": {
            "title": {"type": "string"}, "content": {"type": "string"},
            "answer_type": {"type": "string", "enum": ["single_answer", "multiple_choice"]},
            "options": {"type": ["array", "null"], "items": {"type": "string"}},
            "correct_answer": {"type": "string"},
            "check_expression": {"type": ["string", "null"]},
            "hints": {"type": "array", "items": {"type": "string"}},
            "explanation": {"type": "string"},
        },
        "required": ["title", "content", "answer_type", "correct_answer"],
    }
    FIELDS = ("title", "content", "answer_type", "options", "correct_answer", "check_expression", "hints", "explanation")

    def __init__(self, db, gateway, order, admin_id=None, cancel=None):
        self.db, self.gateway, self.order, self.admin_id = db, gateway, order, admin_id
        self.cancel = cancel  # threading.Event: отмена задания (проверяется шлюзом между попытками)
        self.last_meta: Dict[str, Any] = {}

    def cancel_requested(self) -> bool:
        return bool(self.cancel is not None and self.cancel.is_set())

    def generate(self, prompt_text: str, task_type: str, level: str) -> Dict[str, Any]:
        import json
        from app.ai import prompts
        from app.ai.gateway import Actor
        from app.ai.types import ChatMessage, ChatRequest

        o = self.order
        system = prompts.system_prompt(self.db, "content.exercise", {
            "language": "русский", "subject": o.subject.name if o.subject else "",
            "topic": o.skill.name if o.skill else "", "subtopic": "", "level": level, "difficulty": 2,
            "count": 1, "instructions": (o.instructions or "")[:1000],
        })
        user = (f"Тип ответа: {task_type}. Для multiple_choice correct_answer — индекс верного варианта (с 0). "
                f"Шаблон заказа: {prompt_text[:2000]}\nВерни один JSON-объект.")
        req = ChatRequest(messages=[ChatMessage("user", user)], system=system, max_tokens=1200,
                          json_schema=self.SCHEMA, json_mode=True, timeout_s=60)
        r = self.gateway.chat(self.db, "exercise_generation", req, Actor("admin", self.admin_id or 0), cancel=self.cancel)
        self.last_meta = {"provider": r.provider, "model": r.model, "input_tokens": r.input_tokens,
                          "output_tokens": r.output_tokens, "cost": str(r.cost) if r.cost is not None else None,
                          "currency": r.currency, "is_test": r.is_test, "fallback_used": r.fallback_used}
        text = r.text.strip()
        if text.startswith("```"):
            text = text.strip("`").split("\n", 1)[-1]
        try:
            data = json.loads(text)
        except ValueError:
            raise ValueError("Модель вернула не JSON")
        if not isinstance(data, dict):
            raise ValueError("Модель вернула не объект")
        out = {k: data.get(k) for k in self.FIELDS}
        for k in ("title", "content", "correct_answer"):
            if out[k] is not None and not isinstance(out[k], str):
                out[k] = str(out[k])
        return out
