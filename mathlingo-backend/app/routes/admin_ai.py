# app/routes/admin_ai.py
"""
AI-конвейер: промпт-шаблоны, заказы генерации, квоты (R2 задачи 5-6) —
выделено из admin.py при разбиении по доменам (R4), см.
docs/roadmap/product-technical-plan.md.
"""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List, Optional

from app.database import get_db
from sqlalchemy.exc import IntegrityError

from app.models import Admin, AIGenerationItem, AIGenerationOrder, AIQuota, PromptTemplate, Skill, Subject
from app.schemas import (
    AIGenerationOrderCreate, AIGenerationOrderDetailResponse, AIGenerationOrderResponse,
    AIQuotaResponse, AIQuotaUpdateRequest, PromptTemplateCreate, PromptTemplateResponse,
)
from app.auth import require_role
from app.services import ai_pipeline, ai_quota, feature_flags
from app.routes._admin_rbac import CAN_MANAGE_CONTENT

router = APIRouter(prefix="/admin", tags=["admin_ai"])

# Запуск доступен только superadmin/content_manager (см. решения). Квоты —
# отдельная задача 6, здесь только жёсткий верхний предел на count, чтобы
# один синхронный запрос не мог запросить произвольно много генераций —
# в проекте нет очереди фоновых задач, весь заказ обрабатывается in-request.
MAX_ORDER_COUNT = 20


@router.post("/ai/prompt-templates", response_model=PromptTemplateResponse)
def create_prompt_template(
        body: PromptTemplateCreate,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT),
):
    template = PromptTemplate(**body.dict())
    db.add(template)
    db.commit()
    db.refresh(template)
    return template


@router.get("/ai/prompt-templates", response_model=List[PromptTemplateResponse])
def list_prompt_templates(
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT),
):
    return db.query(PromptTemplate).order_by(PromptTemplate.id.desc()).all()


@router.post("/ai/orders", response_model=AIGenerationOrderDetailResponse)
def create_ai_order(
        body: AIGenerationOrderCreate,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT),
):
    if body.idempotency_key:
        # Повтор того же запроса (двойной клик, повтор после таймаута) не
        # создаёт второй заказ и не списывает квоту повторно.
        existing = db.query(AIGenerationOrder).filter_by(idempotency_key=body.idempotency_key).first()
        if existing is not None:
            if existing.requested_by_admin_id != current_admin.id:
                raise HTTPException(status_code=409, detail="Ключ идемпотентности уже использован")
            return existing
    if body.provider == "gateway" and not feature_flags.is_enabled(db, "ai_content", admin=current_admin):
        raise HTTPException(status_code=404, detail={"code": "feature_disabled", "feature": "ai_content"})
    if not (1 <= body.count <= MAX_ORDER_COUNT):
        raise HTTPException(status_code=400, detail=f"count должен быть от 1 до {MAX_ORDER_COUNT}")

    subject = db.query(Subject).filter(Subject.id == body.subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Раздел не найден")
    skill = db.query(Skill).filter(Skill.id == body.skill_id).first()
    if not skill or skill.subject_id != body.subject_id:
        raise HTTPException(status_code=400, detail="Тема не найдена или не относится к разделу")
    template = db.query(PromptTemplate).filter(PromptTemplate.id == body.prompt_template_id).first()
    if not template:
        raise HTTPException(status_code=404, detail="Шаблон промпта не найден")

    # Списываем квоту ДО генерации, не после — вызов провайдера "стоит"
    # независимо от того, пройдёт ли черновик валидацию (см.
    # app/services/ai_pipeline.py). Неудачная проверка квоты ничего не списывает.
    try:
        ai_quota.check_and_consume(db, current_admin.id, body.count)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Превышена месячная квота на AI-генерацию",
        )

    order = AIGenerationOrder(
        subject_id=body.subject_id,
        skill_id=body.skill_id,
        level=body.level,
        task_type=body.task_type,
        count=body.count,
        constraints=body.constraints,
        prompt_template_id=body.prompt_template_id,
        requested_by_admin_id=current_admin.id,
        provider=body.provider,
        idempotency_key=body.idempotency_key,
        instructions=body.instructions,
        model_version="gateway:exercise_generation" if body.provider == "gateway" else "mock-v1",
    )
    db.add(order)
    try:
        db.commit()
    except IntegrityError:  # параллельный запрос с тем же ключом успел первым
        db.rollback()
        existing = db.query(AIGenerationOrder).filter_by(idempotency_key=body.idempotency_key).first()
        if existing is None or existing.requested_by_admin_id != current_admin.id:
            raise HTTPException(status_code=409, detail="Ключ идемпотентности уже использован")
        return existing
    db.refresh(order)

    if body.provider == "gateway":
        # Фоновая обработка (python -m app.worker): запрос не ждёт модель.
        for i in range(order.count):
            db.add(AIGenerationItem(order_id=order.id, index_in_order=i, status="pending"))
        db.commit()
        db.refresh(order)
        return order

    ai_pipeline.process_order(db, order)
    db.refresh(order)
    return order


@router.get("/ai/orders", response_model=List[AIGenerationOrderResponse])
def list_ai_orders(
        skill_id: Optional[int] = None,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT),
):
    query = db.query(AIGenerationOrder)
    if skill_id is not None:
        query = query.filter(AIGenerationOrder.skill_id == skill_id)
    return query.order_by(AIGenerationOrder.id.desc()).all()


@router.get("/ai/orders/{order_id}", response_model=AIGenerationOrderDetailResponse)
def get_ai_order(
        order_id: int,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT),
):
    order = db.query(AIGenerationOrder).filter(AIGenerationOrder.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Заказ не найден")
    return order


@router.get("/ai/quota", response_model=AIQuotaResponse)
def get_my_ai_quota(
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT),
):
    """Своя квота — доступно и content_manager (не только superadmin)."""
    return ai_quota.get_or_create_quota(db, current_admin.id)


@router.get("/ai/quotas", response_model=List[AIQuotaResponse])
def list_ai_quotas(
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(require_role("superadmin")),
):
    return db.query(AIQuota).all()


@router.put("/ai/quota/{admin_id}", response_model=AIQuotaResponse)
def set_ai_quota(
        admin_id: int,
        body: AIQuotaUpdateRequest,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(require_role("superadmin")),
):
    target = db.query(Admin).filter(Admin.id == admin_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="Администратор не найден")
    if body.monthly_limit < 0:
        raise HTTPException(status_code=400, detail="monthly_limit не может быть отрицательным")
    return ai_quota.set_limit(db, admin_id, body.monthly_limit)


RETRYABLE_ITEM_STATUSES = ("failed_generation", "failed_validation", "failed_answer_check", "failed_duplicate")


@router.post("/ai/orders/{order_id}/items/{item_id}/retry", response_model=AIGenerationOrderDetailResponse)
def retry_ai_item(
        order_id: int,
        item_id: int,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT),
):
    """Повторить неудачный элемент заказа через шлюз (вернуть в очередь)."""
    order = db.query(AIGenerationOrder).filter(AIGenerationOrder.id == order_id).first()
    item = db.query(AIGenerationItem).filter_by(id=item_id, order_id=order_id).first()
    if not order or not item:
        raise HTTPException(status_code=404, detail="Элемент не найден")
    if order.provider != "gateway":
        raise HTTPException(status_code=409, detail="Повтор доступен только для заказов через AI-шлюз")
    if item.status not in RETRYABLE_ITEM_STATUSES or item.task_id is not None:
        raise HTTPException(status_code=409, detail="Этот элемент нельзя повторить")
    try:
        ai_quota.check_and_consume(db, current_admin.id, 1)
    except ValueError:
        raise HTTPException(status_code=429, detail="Превышена месячная квота на AI-генерацию")
    item.status, item.failure_reason, item.attempts, item.locked_until = "pending", None, 0, None
    order.status, order.finished_at = "processing", None
    db.commit()
    db.refresh(order)
    return order


def _cancel_items(db: Session, order: AIGenerationOrder, items) -> dict:
    """pending → cancelled сразу (условный UPDATE: воркер мог успеть захватить);
    processing → cancel_requested (воркер проверит между шагами). Квота
    возвращается только за задания, отменённые до начала обработки."""
    from sqlalchemy import update as sa_update
    now = datetime.utcnow()
    cancelled = requested = 0
    for it in items:
        if it.status == "pending":
            res = db.execute(sa_update(AIGenerationItem)
                             .where(AIGenerationItem.id == it.id, AIGenerationItem.status == "pending")
                             .values(status="cancelled", failure_reason="Отменено администратором до начала обработки",
                                     cancel_requested=True, finished_at=now)
                             .execution_options(synchronize_session=False))
            if res.rowcount == 1:
                cancelled += 1
                continue
            db.refresh(it)
        if it.status == "processing" and not it.cancel_requested:
            res = db.execute(sa_update(AIGenerationItem)
                             .where(AIGenerationItem.id == it.id, AIGenerationItem.status == "processing")
                             .values(cancel_requested=True)
                             .execution_options(synchronize_session=False))
            requested += res.rowcount
    db.commit()
    refunded = bool(cancelled) and ai_quota.refund(db, order.requested_by_admin_id, cancelled)
    open_left = db.query(AIGenerationItem).filter(AIGenerationItem.order_id == order.id,
                                                  AIGenerationItem.status.in_(("pending", "processing"))).count()
    if open_left == 0 and order.status in ("queued", "processing"):
        has_ready = db.query(AIGenerationItem).filter(AIGenerationItem.order_id == order.id,
                                                      AIGenerationItem.status == "ready").count()
        order.status = "completed" if has_ready else "cancelled"
        order.finished_at = now
        db.commit()
    return {"cancelled": cancelled, "cancel_requested": requested, "quota_refunded": cancelled if refunded else 0}


def _gateway_order(db: Session, order_id: int) -> AIGenerationOrder:
    order = db.query(AIGenerationOrder).filter(AIGenerationOrder.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Заказ не найден")
    if order.provider != "gateway":
        raise HTTPException(status_code=409, detail="Отмена доступна только для заказов через AI-шлюз")
    return order


@router.post("/ai/orders/{order_id}/items/{item_id}/cancel")
def cancel_ai_item(order_id: int, item_id: int, db: Session = Depends(get_db),
                   current_admin: Admin = Depends(CAN_MANAGE_CONTENT)):
    """Отменить элемент. Повторный вызов безопасен (идемпотентен)."""
    order = _gateway_order(db, order_id)
    item = db.query(AIGenerationItem).filter_by(id=item_id, order_id=order_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Элемент не найден")
    if item.status not in ("pending", "processing", "cancelled"):
        raise HTTPException(status_code=409, detail="Элемент уже обработан — отменять нечего")
    return _cancel_items(db, order, [item])


@router.post("/ai/orders/{order_id}/cancel")
def cancel_ai_order(order_id: int, db: Session = Depends(get_db),
                    current_admin: Admin = Depends(CAN_MANAGE_CONTENT)):
    """Отменить все незавершённые элементы заказа."""
    order = _gateway_order(db, order_id)
    items = db.query(AIGenerationItem).filter(AIGenerationItem.order_id == order_id,
                                              AIGenerationItem.status.in_(("pending", "processing"))).all()
    return _cancel_items(db, order, items)
