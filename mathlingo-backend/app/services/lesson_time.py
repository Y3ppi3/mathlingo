"""
Время занятий (ВКР-10, docs/MEASUREMENT.md). Клиент присылает, сколько активного
времени накопилось в открытом занятии, — нарастающим итогом, поэтому повтор и
потерянная отправка ничего не портят. Сервер не даёт этому времени превысить
прошедшее по своим часам.
"""
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import LessonVisit, User
from app.services import subscription

# Столько первая отправка может относить на время до себя: клиент шлёт раз в 15
# секунд, запас — на неудавшиеся первые отправки.
FIRST_REPORT_MS = 60_000
CLOCK_SLACK_MS = 5_000
MAX_VISIT_MS = 4 * 60 * 60 * 1000


def ai_in_lessons(db: Session, user: User) -> bool:
    """Есть ли у ученика ИИ-помощник в занятиях из учебного плана (ВКР-09)."""
    return bool(subscription.lesson_ai_actions(db, user))


def mark_ai_used(db: Session, user: User, visit_id: str, skill_id: int, step: str, active_ms: int) -> None:
    """
    Ученик получил ответ ИИ в этом занятии. Подсказку могут попросить раньше
    первой отправки времени, поэтому визит создаётся тем же путём, что и при ней.
    """
    if record(db, user, visit_id, skill_id, step, active_ms) is None:
        return
    db.query(LessonVisit).filter(LessonVisit.user_id == user.id, LessonVisit.visit_id == visit_id).update(
        {LessonVisit.ai_used: True, LessonVisit.ai_available: True}, synchronize_session=False)
    db.commit()


def record(db: Session, user: User, visit_id: str, skill_id: int, step: str, active_ms: int,
           now: Optional[datetime] = None) -> Optional[int]:
    """Сколько времени засчитано визиту; None — под этим id уже другое занятие."""
    now = now or datetime.utcnow()
    mine = db.query(LessonVisit).filter(LessonVisit.user_id == user.id, LessonVisit.visit_id == visit_id)
    row = mine.first()
    if row is None:
        first = min(active_ms, FIRST_REPORT_MS)
        row = LessonVisit(user_id=user.id, visit_id=visit_id, skill_id=skill_id, step=step, active_ms=first,
                          ai_available=ai_in_lessons(db, user), ai_used=False,
                          started_at=now - timedelta(milliseconds=first), last_seen_at=now)
        db.add(row)
        try:
            db.commit()
            return first
        except IntegrityError:  # параллельная отправка того же визита
            db.rollback()
            row = mine.first()
            if row is None:
                raise
    if (row.skill_id, row.step) != (skill_id, step):
        return None
    elapsed = int((now - row.started_at).total_seconds() * 1000) + CLOCK_SLACK_MS
    allowed = max(0, min(active_ms, elapsed, MAX_VISIT_MS))
    # Одним UPDATE: отставшая отправка не уменьшает уже засчитанное.
    mine.filter(LessonVisit.active_ms < allowed).update(
        {LessonVisit.active_ms: allowed, LessonVisit.last_seen_at: now}, synchronize_session=False)
    db.commit()
    return mine.with_entities(LessonVisit.active_ms).scalar()
