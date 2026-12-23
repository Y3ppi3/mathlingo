# app/routes/exam.py
"""
Ф1 контент-бэкбона: выдача банка ЕГЭ/ОГЭ студенту. Быстрая динамическая
подгрузка — пагинация (limit/offset) + фильтры по составному индексу
(exam/track/task_number) + тема. Ответ и разбор НЕ отдаются в выдаче условий —
только в /attempt, после того как студент ответил.

Ф3 добавила тренажёр: /next (что решать дальше), /attempt (проверка + разбор),
/progress (прогресс курса по номерам заданий).
"""
import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.models import ExamTask, User
from app.schemas import (
    ExamAttemptRequest, ExamAttemptResult, ExamHintRequest, ExamHintResponse, ExamProgress,
    ExamTaskList, ExamTaskPublic, ExamTopicFacet,
)
from app.ai.gateway import Gateway, get_gateway
from app.services import exam_hints, exam_trainer, rate_limit

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/exam", tags=["exam"])


def _apply_filters(query, exam, track, topic, task_number):
    if exam is not None:
        query = query.filter(ExamTask.exam == exam)
    if track is not None:
        query = query.filter(ExamTask.track == track)
    if topic is not None:
        query = query.filter(ExamTask.topic == topic)
    if task_number is not None:
        query = query.filter(ExamTask.task_number == task_number)
    return query


@router.get("/tasks", response_model=ExamTaskList)
def list_exam_tasks(
        exam: Optional[str] = Query(default=None),
        track: Optional[str] = Query(default=None),
        topic: Optional[str] = Query(default=None),
        task_number: Optional[int] = Query(default=None),
        limit: int = Query(default=20, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    base = _apply_filters(db.query(ExamTask), exam, track, topic, task_number)
    total = base.order_by(None).count()
    items = base.order_by(ExamTask.task_number, ExamTask.id).offset(offset).limit(limit).all()
    return ExamTaskList(items=items, total=total, limit=limit, offset=offset)


@router.get("/topics", response_model=list[ExamTopicFacet])
def list_topics(
        exam: Optional[str] = Query(default=None),
        track: Optional[str] = Query(default=None),
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    """Фасеты для навигации курса: сколько заданий по каждой (exam, track,
    task_number, topic). Используется деревом тем на фронте."""
    query = db.query(
        ExamTask.exam, ExamTask.track, ExamTask.task_number, ExamTask.topic,
        func.count(ExamTask.id),
    )
    if exam is not None:
        query = query.filter(ExamTask.exam == exam)
    if track is not None:
        query = query.filter(ExamTask.track == track)
    rows = query.group_by(
        ExamTask.exam, ExamTask.track, ExamTask.task_number, ExamTask.topic,
    ).all()
    return [
        ExamTopicFacet(exam=e, track=t, task_number=n, topic=tp, count=c)
        for (e, t, n, tp, c) in rows
    ]


@router.get("/tasks/{task_id}", response_model=ExamTaskPublic)
def get_exam_task(
        task_id: int,
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    task = db.query(ExamTask).filter(ExamTask.id == task_id).first()
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Задание не найдено")
    return task


@router.get("/next", response_model=ExamTaskPublic)
def next_exam_task(
        exam: Optional[str] = Query(default=None),
        track: Optional[str] = Query(default=None),
        topic: Optional[str] = Query(default=None),
        task_number: Optional[int] = Query(default=None),
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    """Что решать дальше: сначала невиденное, потом нерешённое, потом повтор."""
    task = exam_trainer.next_task(
        db, current_user, exam=exam, track=track, topic=topic, task_number=task_number,
    )
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="По этим фильтрам заданий пока нет")
    return task


@router.post("/tasks/{task_id}/hint", response_model=ExamHintResponse)
def get_exam_hint(
        task_id: int,
        body: ExamHintRequest,
        request: Request,
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
        gateway: Gateway = Depends(get_gateway),
):
    """Подсказка Чубзика уровня 1..4. Ни ответ, ни разбор сюда не попадают:
    только ключ перевода и числа из условия (см. app/services/exam_hints.py).
    POST — потому что расходует лимит; CSRF проверяется middleware."""
    rate_limit.check(request, [(rate_limit.EXAM_HINT_PER_ACCOUNT, str(current_user.id))])
    task = db.query(ExamTask).filter(ExamTask.id == task_id).first()
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Задание не найдено")
    from app.ai import settings as ai_settings
    from app.services import assistant_ai, feature_flags, subscription
    mode = "deterministic"
    try:
        mode = ai_settings.get(db, "assistant")["mode"]
    except Exception:  # настройки недоступны — работаем как с подсказками по правилам
        logger.exception("exam_hint_settings_failed")
        db.rollback()
    if mode == "off":
        # Помощник выключен администратором («ИИ → Маршрутизация → Помощник Чубзик»).
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail={"code": "assistant_off", "message": "Подсказки сейчас выключены"})
    hint = exam_hints.build_hint(task, body.level)
    try:
        ai = assistant_ai.ai_hint(
            db, gateway, task, current_user.id, hint.level, attempts=body.attempts, last_answer=body.last_answer,
            locale=body.locale, ai_allowed_by_flag=feature_flags.is_enabled(db, "ai_assistant", user=current_user)
            and subscription.ai_paid(db, current_user))  # ИИ — в платном тарифе (ВКР-07)
    except Exception:  # сбой AI-части не отменяет обычную подсказку
        logger.exception("exam_hint_ai_failed")
        db.rollback()
        ai = assistant_ai.AIHint("unavailable")
    return ExamHintResponse(
        mode=mode,
        ai_status=ai.status,
        ai_text=ai.text,
        ai_is_test=ai.is_test,
        task_id=task.id,
        level=hint.level,
        max_level=exam_hints.MAX_LEVEL,
        category=hint.category,
        key=hint.key,
        params=hint.params,
        animation=hint.animation,
        has_more=hint.level < exam_hints.MAX_LEVEL,
    )


@router.post("/attempt", response_model=ExamAttemptResult)
def submit_exam_attempt(
        body: ExamAttemptRequest,
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    """Проверка ответа. Разбор отдаётся и при ошибке — тренажёр учит, а не судит."""
    task = db.query(ExamTask).filter(ExamTask.id == body.task_id).first()
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Задание не найдено")
    result = exam_trainer.submit_attempt(
        db, current_user, task, body.answer, time_spent_ms=body.time_spent_ms,
        hints_used=body.hints_used,
    )
    return ExamAttemptResult(**result)


@router.get("/progress", response_model=ExamProgress)
def exam_progress(
        exam: Optional[str] = Query(default=None),
        track: Optional[str] = Query(default=None),
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
):
    return ExamProgress(**exam_trainer.compute_progress(db, current_user, exam=exam, track=track))
