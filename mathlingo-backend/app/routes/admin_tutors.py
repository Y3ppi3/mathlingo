# app/routes/admin_tutors.py
"""
Модерация заявок на репетиторство.

До этого админка про репетиторов не знала ничего: профиль публиковался сразу
при сохранении, и в каталог попадало что угодно. Здесь — очередь заявок,
решение по каждой и снятие с публикации уже принятого.

Аудит писать вручную не нужно: middleware audit_logging в main.py логирует
каждый мутирующий запрос под /admin, поэтому approve/reject попадают в журнал
сами (см. модель AuditLog).
"""
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Admin, TutorProfile, TutorStudent, User
from app.routes._admin_rbac import CAN_MANAGE_TUTORS

router = APIRouter(prefix="/admin", tags=["admin_tutors"])


def _iso_utc(dt: Optional[datetime]) -> Optional[str]:
    """Время в БД наивное и в UTC — помечаем зону явно, иначе фронт сдвинет
    его на свой часовой пояс (тот же приём, что в routes/tutors.py)."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


class AdminTutorRow(BaseModel):
    user_id: int
    username: str
    email: str
    avatar_id: Optional[int] = None
    headline: str
    bio: Optional[str] = None
    subjects: Optional[List[str]] = None
    hourly_rate: Optional[int] = None
    status: str
    is_listed: bool
    review_note: Optional[str] = None
    applied_at: Optional[str] = None
    reviewed_at: Optional[str] = None
    reviewed_by: Optional[str] = None
    created_at: Optional[str] = None
    students_active: int = 0
    students_pending: int = 0


class ReviewIn(BaseModel):
    # При отказе комментарий обязателен — проверка в самом эндпоинте, потому
    # что здесь схема общая для approve/reject.
    note: Optional[str] = Field(None, max_length=2000)


class TutorQueueCounts(BaseModel):
    """Счётчики для бейджа в меню админки — фронт не должен тянуть весь список
    ради одного числа."""
    pending: int
    approved: int
    rejected: int
    draft: int


def _row(prof: TutorProfile, user: User, admin_name: Optional[str],
         active: int, pending: int) -> AdminTutorRow:
    return AdminTutorRow(
        user_id=prof.user_id,
        username=user.username,
        email=user.email,
        avatar_id=user.avatar_id,
        headline=prof.headline,
        bio=prof.bio,
        subjects=prof.subjects,
        hourly_rate=prof.hourly_rate,
        status=prof.status,
        is_listed=prof.is_listed,
        review_note=prof.review_note,
        applied_at=_iso_utc(prof.applied_at),
        reviewed_at=_iso_utc(prof.reviewed_at),
        reviewed_by=admin_name,
        created_at=_iso_utc(prof.created_at),
        students_active=active,
        students_pending=pending,
    )


def _student_counts(db: Session) -> dict:
    """Счётчики учеников одним GROUP BY на всех репетиторов сразу — по запросу
    на строку список заявок разъезжался бы на десятки запросов."""
    # SUM(CASE ...), а не COUNT(...) FILTER: FILTER есть не во всех бэкендах,
    # на которых гоняются тесты.
    rows = (
        db.query(
            TutorStudent.tutor_id,
            func.sum(case((TutorStudent.status == "active", 1), else_=0)).label("active"),
            func.sum(case((TutorStudent.status == "pending", 1), else_=0)).label("pending"),
        )
        .group_by(TutorStudent.tutor_id)
        .all()
    )
    return {r.tutor_id: (int(r.active or 0), int(r.pending or 0)) for r in rows}


@router.get("/tutors", response_model=List[AdminTutorRow])
def list_tutor_applications(
    status: Optional[str] = Query(None, description="draft|pending|approved|rejected"),
    db: Session = Depends(get_db),
    current_admin: Admin = Depends(CAN_MANAGE_TUTORS),
):
    """Заявки и профили репетиторов. Ждущие решения — первыми."""
    if status is not None and status not in TutorProfile.STATUSES:
        raise HTTPException(status_code=400, detail="Неизвестный статус")

    q = (
        db.query(TutorProfile, User, Admin)
        .join(User, User.id == TutorProfile.user_id)
        .outerjoin(Admin, Admin.id == TutorProfile.reviewed_by_admin_id)
    )
    if status:
        q = q.filter(TutorProfile.status == status)
    # Нерассмотренные вверху: с ними и работают. Внутри — по времени подачи,
    # старые заявки не должны тонуть под новыми.
    rows = q.order_by(
        (TutorProfile.status != "pending"),
        TutorProfile.applied_at.asc().nullslast(),
        TutorProfile.id.asc(),
    ).all()

    counts = _student_counts(db)
    out: List[AdminTutorRow] = []
    for prof, user, admin in rows:
        active, pending = counts.get(prof.user_id, (0, 0))
        out.append(_row(prof, user, admin.username if admin else None, active, pending))
    return out


@router.get("/tutors/counts", response_model=TutorQueueCounts)
def tutor_queue_counts(
    db: Session = Depends(get_db),
    current_admin: Admin = Depends(CAN_MANAGE_TUTORS),
):
    rows = db.query(TutorProfile.status, func.count()).group_by(TutorProfile.status).all()
    by_status = {s: c for s, c in rows}
    return TutorQueueCounts(
        pending=by_status.get("pending", 0),
        approved=by_status.get("approved", 0),
        rejected=by_status.get("rejected", 0),
        draft=by_status.get("draft", 0),
    )


def _load(db: Session, user_id: int):
    prof = db.query(TutorProfile).filter(TutorProfile.user_id == user_id).first()
    if prof is None:
        raise HTTPException(status_code=404, detail="Профиль репетитора не найден")
    user = db.query(User).filter(User.id == user_id).first()
    return prof, user


def _finish(db: Session, prof: TutorProfile, user: User, admin: Admin) -> AdminTutorRow:
    prof.reviewed_at = datetime.utcnow()
    prof.reviewed_by_admin_id = admin.id
    db.commit()
    db.refresh(prof)
    counts = _student_counts(db).get(prof.user_id, (0, 0))
    return _row(prof, user, admin.username, counts[0], counts[1])


@router.post("/tutors/{user_id}/approve", response_model=AdminTutorRow)
def approve_tutor(
    user_id: int,
    body: ReviewIn,
    db: Session = Depends(get_db),
    current_admin: Admin = Depends(CAN_MANAGE_TUTORS),
):
    """Принять заявку. Профиль появляется в каталоге, если репетитор его не скрыл."""
    prof, user = _load(db, user_id)
    if prof.status == "approved":
        raise HTTPException(status_code=409, detail="Профиль уже принят")
    prof.status = "approved"
    prof.review_note = (body.note or "").strip() or None
    return _finish(db, prof, user, current_admin)


@router.post("/tutors/{user_id}/reject", response_model=AdminTutorRow)
def reject_tutor(
    user_id: int,
    body: ReviewIn,
    db: Session = Depends(get_db),
    current_admin: Admin = Depends(CAN_MANAGE_TUTORS),
):
    """
    Отклонить заявку. Причина обязательна: репетитор увидит её в кабинете и
    сможет исправить профиль — отказ без объяснения нечем отработать.
    """
    prof, user = _load(db, user_id)
    note = (body.note or "").strip()
    if len(note) < 10:
        raise HTTPException(status_code=400, detail="Укажите причину отказа (не короче 10 символов)")
    prof.status = "rejected"
    prof.review_note = note
    return _finish(db, prof, user, current_admin)


@router.post("/tutors/{user_id}/unpublish", response_model=AdminTutorRow)
def unpublish_tutor(
    user_id: int,
    body: ReviewIn,
    db: Session = Depends(get_db),
    current_admin: Admin = Depends(CAN_MANAGE_TUTORS),
):
    """
    Снять с публикации уже принятого репетитора (approved → rejected).

    Существующие связи с учениками НЕ рвутся: у людей могут идти оплаченные
    занятия, и обрывать их решением о каталоге неправильно. Профиль просто
    исчезает из выдачи, новые заявки к нему подать нельзя.
    """
    prof, user = _load(db, user_id)
    if prof.status != "approved":
        raise HTTPException(status_code=409, detail="Снять с публикации можно только принятый профиль")
    note = (body.note or "").strip()
    if len(note) < 10:
        raise HTTPException(status_code=400, detail="Укажите причину (не короче 10 символов)")
    prof.status = "rejected"
    prof.review_note = note
    return _finish(db, prof, user, current_admin)
