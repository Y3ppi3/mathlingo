"""
Кабинет вуза: подписка и преподаватели (ВКР-15, docs/ROLES.md). Флаг
teacher_accounts. Группы и назначения преподавателей — в routes/teacher.py.

Преподавателя подключает не представитель, а сам преподаватель, принимая
приглашение: после этого вуз может менять его группы.
"""
import os
import secrets
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.models import (
    Admin, Organization, OrganizationInvite, OrganizationSubscription, OrganizationTeacher,
    StudentGroupMember, User, UserRole,
)
from app.routes import teacher as roles
from app.services import email, rate_limit, subscription
from app.services.feature_flags import require_feature

FEATURE = [Depends(require_feature("teacher_accounts"))]
router = APIRouter(prefix="/api", tags=["university"], dependencies=FEATURE)
admin_router = APIRouter(prefix="/admin/learning", tags=["admin_roles"], dependencies=FEATURE)

INVITE_DAYS = 14


def _organization(user: User = Depends(roles.current_representative), db: Session = Depends(get_db)) -> Organization:
    found = db.query(Organization).filter(Organization.representative_user_id == user.id).first()
    if found is None:
        raise HTTPException(status_code=404, detail="Организация не назначена")
    return found


def _subscription_view(item: OrganizationSubscription) -> dict:
    return {"id": item.id, "status": item.status, "seats": item.seats, "months": item.months,
            "starts_on": item.starts_on, "ends_on": item.ends_on, "requested_at": item.requested_at,
            "expired": item.status == "active" and item.ends_on < subscription.today()}


def _overview(db: Session, organization: Organization) -> dict:
    items = (db.query(OrganizationSubscription)
             .filter(OrganizationSubscription.organization_id == organization.id)
             .order_by(OrganizationSubscription.id.desc()).all())
    now = subscription.current(db, organization.id)
    teachers = (db.query(User).join(OrganizationTeacher, OrganizationTeacher.teacher_user_id == User.id)
                .join(UserRole, UserRole.user_id == User.id)
                .filter(OrganizationTeacher.organization_id == organization.id, UserRole.role == "teacher")
                .order_by(User.username).all())
    invites = (db.query(OrganizationInvite)
               .filter(OrganizationInvite.organization_id == organization.id, OrganizationInvite.revoked_at.is_(None),
                       OrganizationInvite.accepted_at.is_(None), OrganizationInvite.expires_at > datetime.utcnow())
               .order_by(OrganizationInvite.id.desc()).all())
    return {
        "organization": organization.name,
        "seats": now.seats if now else None,
        "until": subscription.paid_until(db, organization.id),
        "seats_used": len(teachers),
        "teachers": [{"id": t.id, "username": t.username} for t in teachers],
        "invites": [{"id": i.id, "email": i.email, "expires_at": i.expires_at} for i in invites],
        "history": [_subscription_view(i) for i in items],
        "email_available": email.email_configured(),
    }


@router.get("/university/subscription")
def my_subscription(organization: Organization = Depends(_organization), db: Session = Depends(get_db)):
    return _overview(db, organization)


class SubscriptionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    seats: int = Field(ge=1, le=1000)
    months: Literal[1, 3, 6, 12]


def _pending(db: Session, organization_id: int):
    return db.query(OrganizationSubscription).filter(
        OrganizationSubscription.organization_id == organization_id,
        OrganizationSubscription.status == "requested").first()


@router.post("/university/subscription/request", status_code=201)
def request_subscription(body: SubscriptionRequest, organization: Organization = Depends(_organization),
                         db: Session = Depends(get_db)):
    subscription.lock(db, organization.id)
    if _pending(db, organization.id) is not None:
        raise HTTPException(status_code=409, detail={"code": "already_requested"})
    db.add(OrganizationSubscription(organization_id=organization.id, seats=body.seats, months=body.months,
                                    requested_by_user_id=organization.representative_user_id))
    db.commit()
    return _overview(db, organization)


@router.delete("/university/subscription/request")
def withdraw_request(organization: Organization = Depends(_organization), db: Session = Depends(get_db)):
    item = _pending(db, organization.id)
    if item is None:
        raise HTTPException(status_code=404, detail="Заявки нет")
    item.status, item.cancelled_at = "cancelled", datetime.utcnow()
    db.commit()
    return _overview(db, organization)


def _free_seat(db: Session, organization_id: int) -> None:
    now = subscription.current(db, organization_id)
    if now is None:
        raise HTTPException(status_code=409, detail={"code": "no_subscription",
                                                     "message": "У вуза нет действующей подписки"})
    if subscription.seats_used(db, organization_id) >= now.seats:
        raise HTTPException(status_code=409, detail={"code": "no_seats", "message": "Все места заняты"})


class TeacherInvite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr


@router.post("/university/teachers/invite", status_code=201)
def invite_teacher(body: TeacherInvite, request: Request, organization: Organization = Depends(_organization),
                   db: Session = Depends(get_db)):
    """Ответ не зависит от того, есть ли аккаунт с этим адресом."""
    _free_seat(db, organization.id)
    address = body.email.lower()
    rate_limit.check(request, [(rate_limit.INVITE_EMAIL_PER_TEACHER, str(organization.representative_user_id))])
    for old in db.query(OrganizationInvite).filter(
            OrganizationInvite.organization_id == organization.id, OrganizationInvite.email == address,
            OrganizationInvite.revoked_at.is_(None), OrganizationInvite.accepted_at.is_(None)):
        old.revoked_at = datetime.utcnow()
    code = secrets.token_urlsafe(24)
    db.add(OrganizationInvite(organization_id=organization.id, email=address, code_hash=roles._hash(code),
                              expires_at=datetime.utcnow() + timedelta(days=INVITE_DAYS)))
    db.commit()
    sent = False
    provider = email.smtp_provider()
    if provider is not None:
        base = (os.getenv("FRONTEND_BASE_URL") or "http://localhost:5173").rstrip("/")
        try:
            rate_limit.check(request, [(rate_limit.INVITE_EMAIL_PER_ADDRESS, address)])
            provider.send(to=address, subject="Приглашение преподавателя на MathLingo", body=(
                f"«{roles._plain(organization.name)}» приглашает вас преподавать на MathLingo.\n\n"
                f"Откройте ссылку (действует {INVITE_DAYS} дней):\n{base}/organization-invite#code={code}\n\n"
                "Если вы не ждали этого письма, просто проигнорируйте его."))
            sent = True
        except Exception as e:  # noqa: BLE001 — адрес и текст в лог не идут
            roles.logger.warning("teacher_invite_email_failed error=%s", type(e).__name__)
    # Ссылка показывается один раз: если письмо не ушло, её передают вручную.
    return {**_overview(db, organization), "code": code, "sent": sent}


@router.delete("/university/invites/{invite_id}")
def revoke_teacher_invite(invite_id: int, organization: Organization = Depends(_organization),
                          db: Session = Depends(get_db)):
    invite = db.get(OrganizationInvite, invite_id)
    if invite is None or invite.organization_id != organization.id:
        raise HTTPException(status_code=404, detail="Приглашение не найдено")
    invite.revoked_at = invite.revoked_at or datetime.utcnow()
    db.commit()
    return _overview(db, organization)


@router.delete("/university/teachers/{user_id}")
def disconnect_teacher(user_id: int, organization: Organization = Depends(_organization),
                       db: Session = Depends(get_db)):
    link = db.get(OrganizationTeacher, user_id)
    if link is None or link.organization_id != organization.id:
        raise HTTPException(status_code=404, detail="Преподаватель не подключён")
    db.delete(link)  # группы и назначения остаются у преподавателя
    db.commit()
    return _overview(db, organization)


# ------------------------------------------------------------------ преподаватель

@router.get("/account/access")
def my_access(user: User = Depends(roles.current_teacher), db: Session = Depends(get_db)):
    return subscription.teacher_access(db, user.id)


class InviteAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=16, max_length=128)
    become_teacher: bool = False


def _target(db: Session, code: str, user: User) -> tuple[OrganizationInvite, Organization]:
    missing = HTTPException(status_code=404, detail={"code": "invite_invalid",
                                                     "message": "Приглашение недействительно или истекло"})
    invite = db.query(OrganizationInvite).filter(OrganizationInvite.code_hash == roles._hash(code)).first()
    if invite is None or invite.revoked_at is not None or invite.expires_at <= datetime.utcnow():
        raise missing
    if invite.accepted_user_id not in (None, user.id):
        raise missing
    return invite, db.get(Organization, invite.organization_id)


def _state(db: Session, user: User, invite: OrganizationInvite, organization: Organization) -> str:
    link = db.get(OrganizationTeacher, user.id)
    role = roles.role_of(db, user.id)
    if link is not None and role == "teacher":
        return "already_member" if link.organization_id == organization.id else "other_organization"
    if invite.accepted_at is not None:  # отключён после принятия: нужно новое приглашение
        return "used"
    if user.email.lower() != invite.email:
        return "wrong_email"
    if role == "university":
        return "not_eligible"
    if role == "student" and db.query(StudentGroupMember).filter(StudentGroupMember.user_id == user.id).first():
        return "in_group"
    now = subscription.current(db, organization.id)
    if now is None:
        return "no_subscription"
    if subscription.seats_used(db, organization.id) >= now.seats:
        return "no_seats"
    return "needs_consent" if role == "student" else "can_join"


@router.post("/account/organization-invites/preview")
def preview_teacher_invite(body: InviteAnswer, request: Request, user: User = Depends(get_current_user),
                           db: Session = Depends(get_db)):
    rate_limit.check(request, [(rate_limit.INVITE_PER_ACCOUNT, str(user.id))])
    invite, organization = _target(db, body.code, user)
    return {"organization": organization.name, "state": _state(db, user, invite, organization)}


@router.post("/account/organization-invites/accept")
def accept_teacher_invite(body: InviteAnswer, request: Request, user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    rate_limit.check(request, [(rate_limit.INVITE_PER_ACCOUNT, str(user.id))])
    invite, organization = _target(db, body.code, user)
    subscription.lock(db, organization.id)
    db.refresh(invite)
    state = _state(db, user, invite, organization)
    if state == "needs_consent" and not body.become_teacher:
        raise HTTPException(status_code=409, detail={"code": state,
                                                     "message": "Подтвердите, что аккаунт станет преподавательским"})
    if state not in ("can_join", "needs_consent", "already_member"):
        raise HTTPException(status_code=409, detail={"code": state, "message": "Принять приглашение нельзя"})
    if state != "already_member":
        row = db.get(UserRole, user.id)
        if row is None:
            db.add(UserRole(user_id=user.id, role="teacher"))
        link = db.get(OrganizationTeacher, user.id)
        if link is None:
            db.add(OrganizationTeacher(teacher_user_id=user.id, organization_id=organization.id))
        else:  # осталась связь от прежней роли
            link.organization_id = organization.id
        invite.accepted_at, invite.accepted_user_id = datetime.utcnow(), user.id
        db.commit()
    return {"organization": organization.name, "state": "already_member"}


# ------------------------------------------------------------------ сотрудник

def _admin_view(db: Session, item: OrganizationSubscription) -> dict:
    organization = db.get(Organization, item.organization_id)
    return {**_subscription_view(item), "organization": organization.name, "document": item.document,
            "seats_used": subscription.seats_used(db, organization.id)}


@admin_router.get("/subscriptions")
def list_subscriptions(db: Session = Depends(get_db), _: Admin = Depends(roles.CAN_ASSIGN_ROLES)):
    items = (db.query(OrganizationSubscription)
             .order_by((OrganizationSubscription.status != "requested"), OrganizationSubscription.id.desc())
             .limit(200).all())
    return [_admin_view(db, i) for i in items]


class Activation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    document: str = Field(min_length=1, max_length=120)


def _item(db: Session, item_id: int) -> OrganizationSubscription:
    item = db.get(OrganizationSubscription, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Заявка не найдена")
    subscription.lock(db, item.organization_id)
    db.refresh(item)
    return item


@admin_router.post("/subscriptions/{item_id}/activate")
def activate(item_id: int, body: Activation, db: Session = Depends(get_db),
             admin: Admin = Depends(roles.CAN_ASSIGN_ROLES)):
    """Открыть доступ по документу об оплате. Сама платформа деньги не принимает."""
    item = _item(db, item_id)
    if item.status != "requested":
        raise HTTPException(status_code=409, detail={"code": "not_requested"})
    document = body.document.strip()
    if not document:
        raise HTTPException(status_code=422, detail="Укажите документ")
    item.starts_on, item.ends_on = subscription.period_for(db, item.organization_id, item.months)
    item.status, item.document = "active", document
    item.activated_by_admin_id, item.activated_at = admin.id, datetime.utcnow()
    db.commit()
    return _admin_view(db, item)


@admin_router.post("/subscriptions/{item_id}/cancel")
def cancel(item_id: int, db: Session = Depends(get_db), _: Admin = Depends(roles.CAN_ASSIGN_ROLES)):
    item = _item(db, item_id)
    if item.status != "cancelled":
        item.status, item.cancelled_at = "cancelled", datetime.utcnow()
        db.commit()
    return _admin_view(db, item)
