"""
Доступ по тарифам (ВКР-07, ВКР-15; docs/TARIFFS.md, docs/ROLES.md).

Доступ считается здесь и только здесь. Пока флаг tariffs выключен, личные тарифы
ничего не ограничивают, а их таблица не читается.
"""
import calendar
from datetime import date, datetime, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.ai import settings as ai_settings
from app.models import (
    AIRoute, Organization, OrganizationSubscription, OrganizationTeacher, User, UserRole, UserSubscription,
)
from app.services import feature_flags


def tariffs_on(db: Session, user: User) -> bool:
    return feature_flags.is_enabled(db, "tariffs", user=user)


def ai_paid(db: Session, user: User) -> bool:
    """ИИ входит в платный тариф ученика. Без тарифов он никого не ограничивает."""
    return not tariffs_on(db, user) or personal_until(db, user.id, "student") is not None


def teaching_allowed(db: Session, user: User) -> bool:
    """Новые группы, приглашения и задания: личный тариф преподавателя или подписка вуза."""
    return not tariffs_on(db, user) or teacher_access(db, user)["until"] is not None


def lesson_ai_actions(db: Session, user: User) -> list[str]:
    """
    Чем ИИ помогает этому ученику в занятии: "hint", "mistake". Пусто — ИИ нет:
    флаг ai_lessons выключен, нет платного тарифа, помощник не в режиме
    hybrid/ai или нет маршрута.
    """
    # Сначала флаг: без него таблицы ИИ не читаются.
    if not feature_flags.is_enabled(db, "ai_lessons", user=user) or not ai_paid(db, user):
        return []
    if ai_settings.get(db, "assistant")["mode"] not in ("hybrid", "ai"):
        return []
    ready = {route.purpose for route in db.query(AIRoute).filter(AIRoute.enabled.is_(True)) if route.chain}
    return [action for action, purpose in (("hint", "hint"), ("mistake", "error_analysis")) if purpose in ready]


def today() -> date:
    return datetime.utcnow().date()


def add_months(start: date, months: int) -> date:
    month = start.month - 1 + months
    year, month = start.year + month // 12, month % 12 + 1
    return date(year, month, min(start.day, calendar.monthrange(year, month)[1]))


def _active(db: Session, organization_id: int):
    return db.query(OrganizationSubscription).filter(
        OrganizationSubscription.organization_id == organization_id, OrganizationSubscription.status == "active")


def _covering(query, model, day: date):
    return query.filter(model.starts_on <= day, model.ends_on >= day).order_by(model.id.desc()).first()


def _chain_end(query, model, day: date) -> Optional[date]:
    """Последний день доступа с учётом уже оформленных продлений без разрыва."""
    found = _covering(query, model, day)
    if found is None:
        return None
    end = found.ends_on
    for item in query.filter(model.ends_on > end).order_by(model.starts_on).all():
        if item.starts_on <= end + timedelta(days=1):
            end = max(end, item.ends_on)
    return end


def _next_period(end: Optional[date], months: int, day: date) -> tuple[date, date]:
    """Новый срок начинается сегодня или сразу после уже оплаченного."""
    start = end + timedelta(days=1) if end else day
    return start, add_months(start, months) - timedelta(days=1)


def _personal(db: Session, user_id: int, plan: str):
    return db.query(UserSubscription).filter(
        UserSubscription.user_id == user_id, UserSubscription.plan == plan, UserSubscription.status == "active")


def personal_until(db: Session, user_id: int, plan: str, on: Optional[date] = None) -> Optional[date]:
    return _chain_end(_personal(db, user_id, plan), UserSubscription, on or today())


def personal_period(db: Session, user_id: int, plan: str, months: int) -> tuple[date, date]:
    day = today()
    return _next_period(personal_until(db, user_id, plan, day), months, day)


def current(db: Session, organization_id: int, on: Optional[date] = None) -> Optional[OrganizationSubscription]:
    return _covering(_active(db, organization_id), OrganizationSubscription, on or today())


def paid_until(db: Session, organization_id: int, on: Optional[date] = None) -> Optional[date]:
    return _chain_end(_active(db, organization_id), OrganizationSubscription, on or today())


def period_for(db: Session, organization_id: int, months: int, on: Optional[date] = None) -> tuple[date, date]:
    day = on or today()
    return _next_period(paid_until(db, organization_id, day), months, day)


def lock(db: Session, organization_id: int) -> Organization:
    """Места считаются по очереди: два приглашения не займут одно и то же."""
    return (db.query(Organization).filter(Organization.id == organization_id)
            .with_for_update().populate_existing().one())


def seats_used(db: Session, organization_id: int) -> int:
    return (db.query(OrganizationTeacher)
            .join(UserRole, UserRole.user_id == OrganizationTeacher.teacher_user_id)
            .filter(OrganizationTeacher.organization_id == organization_id, UserRole.role == "teacher").count())


def teacher_access(db: Session, user: User) -> dict:
    """source — откуда оплаченный доступ; organization — к какому вузу подключён."""
    link = db.get(OrganizationTeacher, user.id)
    organization = db.get(Organization, link.organization_id) if link else None
    until = paid_until(db, organization.id) if organization else None
    result = {"source": "organization" if until else None,
              "organization": organization.name if organization else None, "until": until}
    if tariffs_on(db, user):
        own = personal_until(db, user.id, "teacher")
        if own and (until is None or own > until):
            result.update(source="personal", until=own)
        result["required"] = result["until"] is None
    return result
