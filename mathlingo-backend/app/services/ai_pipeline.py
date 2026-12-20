"""
R2 task 5: конвейер обработки одного AI-заказа. Каждая стадия пишет свой
результат в отдельное поле AIGenerationItem (не одно булево
"прошло/не прошло") — это и есть требование "хранить... результаты,
статусы проверок" из решений: ревьюер должен видеть, на чём конкретно
споткнулось задание, а не только факт отказа.

AI НИКОГДА не публикует сам: пайплайн доводит задание максимум до
status="draft" в обычной content-модели (см. app/routes/admin.py,
TASK_TRANSITIONS) — дальше draft -> in_review -> approved -> published
идёт через ТЕ ЖЕ эндпоинты и права, что и у ручного контента, отдельного
"review UI" для AI не строится.
"""
import bleach
from datetime import datetime
from typing import Any, Dict, Optional

from pydantic import BaseModel, ValidationError
from sqlalchemy.orm import Session

from app.models import AIGenerationItem, AIGenerationOrder, Task
from app.services.ai_provider import AIProviderClient, MockAIProvider

ALLOWED_TAGS = ["p", "b", "i", "em", "strong", "sup", "sub", "br", "span"]
ALLOWED_ATTRS: Dict[str, list] = {}


class _DraftSchema(BaseModel):
    """Схема черновика — независима от TaskCreate (admin API): пайплайн не
    должен ломаться от несвязанных изменений схемы админ-эндпоинтов."""
    title: str
    content: str
    answer_type: str
    options: Optional[list] = None
    correct_answer: str


def _validate_schema(draft: Dict[str, Any]) -> Dict[str, Any]:
    try:
        _DraftSchema(**draft)
        return {"valid": True, "errors": []}
    except ValidationError as e:
        return {"valid": False, "errors": [err["msg"] for err in e.errors()]}


def _sanitize(draft: Dict[str, Any]) -> Dict[str, Any]:
    original_content = draft.get("content", "")
    clean_content = bleach.clean(original_content, tags=ALLOWED_TAGS, attributes=ALLOWED_ATTRS, strip=True)
    draft["content"] = clean_content

    changed = clean_content != original_content
    if draft.get("options"):
        clean_options = [bleach.clean(o, tags=ALLOWED_TAGS, attributes=ALLOWED_ATTRS, strip=True) for o in draft["options"]]
        changed = changed or clean_options != draft["options"]
        draft["options"] = clean_options

    return {"changed": changed, "content_became_empty": not clean_content.strip()}


def _check_deterministic_answer(draft: Dict[str, Any]) -> Dict[str, Any]:
    answer_type = draft.get("answer_type")
    correct_answer = draft.get("correct_answer")
    options = draft.get("options")

    if answer_type == "multiple_choice":
        if not options:
            return {"passed": False, "detail": "multiple_choice без options"}
        if not (correct_answer or "").isdigit() or not (0 <= int(correct_answer) < len(options)):
            return {"passed": False, "detail": "correct_answer не индекс в пределах options"}
        return {"passed": True, "detail": None}

    if not (correct_answer or "").strip():
        return {"passed": False, "detail": "correct_answer пуст"}
    return {"passed": True, "detail": None}


def _ai_critic(draft: Dict[str, Any]) -> Dict[str, Any]:
    """
    Заглушка (R2 task 5 — "критик как дополнительный сигнал", не блокирует
    попадание в draft, только сигнал для ревьюера). Реальная модель-критик —
    после закрытия decision gate по провайдеру.
    """
    content = draft.get("content", "")
    if len(content.strip()) < 10:
        return {"verdict": "low_quality", "note": "Слишком короткое условие"}
    return {"verdict": "ok", "note": None}


def _check_math(draft: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """
    Математическая проверка кодом (Content Studio): если модель дала
    check_expression (арифметика без переменных), его значение должно совпасть
    с correct_answer. Нет выражения — None (не проверялось), а не «прошло».
    """
    expr = draft.get("check_expression")
    if not expr or draft.get("answer_type") != "single_answer":
        return None
    from app.ai.math_suite import safe_eval
    try:
        expected = safe_eval(str(expr))
        given = safe_eval(str(draft.get("correct_answer", "")).replace(",", "."))
    except Exception:
        return {"passed": False, "detail": "check_expression или ответ не разбираются"}
    if abs(expected - given) > 1e-6 * max(1.0, abs(expected)):
        return {"passed": False, "detail": f"ответ не совпадает с вычисленным значением ({expected:g})"}
    return {"passed": True, "detail": None}


def _normalize(text: str) -> str:
    import re
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text or "")).strip().lower()


def _check_duplicate(db: Session, order: AIGenerationOrder, item: AIGenerationItem, draft: Dict[str, Any]) -> Dict[str, Any]:
    """Точный дубль после нормализации: среди заданий темы и уже готовых элементов заказа."""
    norm = _normalize(draft.get("content", ""))
    for t in db.query(Task.id, Task.content).filter(Task.skill_id == order.skill_id).limit(5000):
        if t.id != item.task_id and _normalize(t.content) == norm:
            return {"duplicate": True, "of_task_id": t.id}
    return {"duplicate": False, "of_task_id": None}


def process_item(
    db: Session,
    order: AIGenerationOrder,
    item: AIGenerationItem,
    provider: AIProviderClient,
) -> None:
    prompt_text = order.prompt_template.template_text if order.prompt_template else ""

    try:
        draft = provider.generate(prompt_text, order.task_type, order.level)
    except Exception as e:
        from app.ai.redact import redact
        item.status = "failed_generation"
        item.failure_reason = redact(str(e))[:500]
        item.generation_meta = getattr(provider, "last_meta", None) or None
        db.commit()
        return
    item.generation_meta = getattr(provider, "last_meta", None) or None
    # Отмена, запрошенная, пока модель отвечала: ответ не нужен — черновик не создаём.
    cancel_check = getattr(provider, "cancel_requested", None)
    if callable(cancel_check) and cancel_check():
        item.status, item.failure_reason = "cancelled", "Отменено администратором"
        db.commit()
        return

    item.draft_json = draft

    validation_result = _validate_schema(draft)
    item.validation_result = validation_result
    if not validation_result["valid"]:
        item.status = "failed_validation"
        item.failure_reason = "; ".join(validation_result["errors"])
        db.commit()
        return

    sanitization_result = _sanitize(draft)
    item.sanitization_result = sanitization_result
    item.draft_json = draft  # sanitize() мутирует draft на месте
    if sanitization_result["content_became_empty"]:
        item.status = "failed_validation"
        item.failure_reason = "После санитизации условие оказалось пустым"
        db.commit()
        return

    answer_check = _check_deterministic_answer(draft)
    item.deterministic_check_result = answer_check
    if not answer_check["passed"]:
        item.status = "failed_answer_check"
        item.failure_reason = answer_check["detail"]
        db.commit()
        return

    math_check = _check_math(draft)
    if math_check is not None:
        item.deterministic_check_result = {**answer_check, "math": math_check}
        if not math_check["passed"]:
            item.status = "failed_answer_check"
            item.failure_reason = math_check["detail"]
            db.commit()
            return

    # Только для шлюза: тестовый генератор (mock) намеренно даёт однотипные
    # задачи, проверка дублей для него сделала бы старые тесты случайными.
    dup = _check_duplicate(db, order, item, draft) if order.provider == "gateway" else None
    item.duplicate_check_result = dup
    if dup and dup["duplicate"]:
        item.status = "failed_duplicate"
        item.failure_reason = f"Совпадает с заданием #{dup['of_task_id']}"
        db.commit()
        return

    item.ai_critic_result = _ai_critic(draft)

    # Защита от повторного создания черновика (повтор воркера после сбоя).
    if item.task_id is not None:
        item.status = "ready"
        db.commit()
        return

    task = Task(
        title=draft["title"],
        content=draft["content"],
        answer_type=draft["answer_type"],
        options=draft.get("options"),
        correct_answer=draft["correct_answer"],
        subject=order.subject.code if order.subject else "",
        subject_id=order.subject_id,
        skill_id=order.skill_id,
        level=order.level,
        status="draft",
        version=1,
        source="ai",
        created_by_admin_id=order.requested_by_admin_id,
    )
    db.add(task)
    db.flush()  # получить task.id до записи в item

    item.task_id = task.id
    item.status = "ready"
    db.commit()


def process_order(db: Session, order: AIGenerationOrder, provider: Optional[AIProviderClient] = None) -> AIGenerationOrder:
    """
    Синхронная обработка всего заказа — в проекте нет очереди фоновых задач,
    при подключении реального провайдера и больших count это надо будет
    вынести в фон (см. docstring AIGenerationOrder в app/models.py).
    """
    provider = provider or MockAIProvider()
    order.status = "processing"
    db.commit()

    try:
        for i in range(order.count):
            item = AIGenerationItem(order_id=order.id, index_in_order=i, status="pending")
            db.add(item)
            db.commit()
            db.refresh(item)
            process_item(db, order, item, provider)
    except Exception as e:  # D3: заказ не должен навсегда остаться в processing
        import logging
        from app.ai.redact import redact
        db.rollback()
        logging.getLogger("mathlingo.ai").exception("ai_order_failed order=%s", order.id)
        for item in db.query(AIGenerationItem).filter_by(order_id=order.id, status="pending").all():
            item.status, item.failure_reason = "failed_generation", redact(type(e).__name__)
        order.status = "failed"
        db.commit()
        db.refresh(order)
        return order

    order.status = "completed"
    order.created_at = order.created_at or datetime.utcnow()
    db.commit()
    db.refresh(order)
    return order
