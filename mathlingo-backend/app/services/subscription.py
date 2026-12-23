"""
Подписка вуза и доступ преподавателя (ВКР-15, docs/ROLES.md).

Доступ считается здесь и только здесь. Пока личных тарифов нет (ВКР-07/08), он
показывается в кабинетах, но функций преподавателя не ограничивает; проверку
тарифа добавлять сюда же.
"""
import calendar
from datetime import date, datetime, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.ai import settings as ai_settings
from app.models import AIRoute, Organization, OrganizationSubscription, OrganizationTeacher, User, UserRole
from app.services import feature_flags


def lesson_ai_actions(db: Session, user: User) -> list[str]:
    """
    Чем ИИ помогает этому ученику в занятии: "hint", "mistake". Пусто — ИИ нет:
    флаг ai_lessons выключен, помощник не в режиме hybrid/ai или нет маршрута.
    Тарифов для учеников пока нет — ВКР-07 добавит проверку подписки сюда.
    """
    # Сначала флаг: без него таблицы ИИ не читаются.
    if not feature_flags.is_enabled(db, "ai_lessons", user=user):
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


def current(db: Session, organization_id: int, on: Optional[date] = None) -> Optional[OrganizationSubscription]:
    day = on or today()
    return (_active(db, organization_id)
            .filter(OrganizationSubscription.starts_on <= day, OrganizationSubscription.ends_on >= day)
            .order_by(OrganizationSubscription.id.desc()).first())


def paid_until(db: Session, organization_id: int, on: Optional[date] = None) -> Optional[date]:
    """Последний день доступа с учётом уже оформленных продлений без разрыва."""
    found = current(db, organization_id, on)
    if found is None:
        return None
    end = found.ends_on
    later = (_active(db, organization_id).filter(OrganizationSubscription.ends_on > end)
             .order_by(OrganizationSubscription.starts_on).all())
    for item in later:
        if item.starts_on <= end + timedelta(days=1):
            end = max(end, item.ends_on)
    return end


def period_for(db: Session, organization_id: int, months: int, on: Optional[date] = None) -> tuple[date, date]:
    """Новый срок начинается сегодня или сразу после уже оплаченного."""
    day = on or today()
    end = paid_until(db, organization_id, day)
    start = end + timedelta(days=1) if end else day
    return start, add_months(start, months) - timedelta(days=1)


def lock(db: Session, organization_id: int) -> Organization:
    """Места считаются по очереди: два приглашения не займут одно и то же."""
    return (db.query(Organization).filter(Organization.id == organization_id)
            .with_for_update().populate_existing().one())


def seats_used(db: Session, organization_id: int) -> int:
    return (db.query(OrganizationTeacher)
            .join(UserRole, UserRole.user_id == OrganizationTeacher.teacher_user_id)
            .filter(OrganizationTeacher.organization_id == organization_id, UserRole.role == "teacher").count())


def teacher_access(db: Session, user_id: int) -> dict:
    """source — откуда оплаченный доступ; organization — к какому вузу подключён."""
    link = db.get(OrganizationTeacher, user_id)
    if link is None:
        return {"source": None, "organization": None, "until": None}
    organization = db.get(Organization, link.organization_id)
    until = paid_until(db, organization.id)
    return {"source": "organization" if until else None, "organization": organization.name, "until": until}
