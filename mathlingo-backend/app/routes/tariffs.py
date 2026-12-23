"""
Тарифы (ВКР-07, docs/TARIFFS.md): что у пользователя подключено и что можно
купить, и выдача доступа сотрудником. Денег платформа пока не принимает.
"""
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.models import Admin, Organization, User, UserSubscription
from app.routes import teacher as roles
from app.services import subscription, tariffs
from app.services.feature_flags import require_feature

FEATURE = [Depends(require_feature("tariffs"))]
router = APIRouter(prefix="/api", tags=["tariffs"], dependencies=FEATURE)
admin_router = APIRouter(prefix="/admin/learning/user-subscriptions", tags=["admin_tariffs"], dependencies=FEATURE)


@router.get("/account/subscription")
def my_subscription(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    role = roles.role_of(db, user.id)
    until, source, organization = None, None, None
    if role == "teacher":
        access = subscription.teacher_access(db, user)
        until, source, organization = access["until"], access["source"], access["organization"]
    elif role == "university":
        found = db.query(Organization).filter(Organization.representative_user_id == user.id).first()
        if found:
            organization = found.name
            until = subscription.paid_until(db, found.id)
            source = "organization" if until else None
    else:
        until = subscription.personal_until(db, user.id, "student")
        source = "personal" if until else None
    paid = until is not None
    return {
        "role": role, "paid": paid, "until": until, "source": source, "organization": organization,
        # Реклама — только у бесплатного ученика (ВКР-12).
        "features": {"ads": role == "student" and not paid, "ai": paid and role == "student", "teaching": paid and role == "teacher"},
        "offers": tariffs.offers(role) if role in tariffs.PLANS else [],
        # Подключит ВКР-08; до него доступ выдаёт сотрудник.
        "payment_available": False,
    }


def _view(item: UserSubscription, user: User) -> dict:
    return {"id": item.id, "user": {"id": user.id, "username": user.username, "email": user.email},
            "plan": item.plan, "months": item.months,
            "price_rub": None if item.price_kopecks is None else item.price_kopecks // 100,
            "status": item.status, "starts_on": item.starts_on, "ends_on": item.ends_on, "source": item.source,
            "document": item.document, "expired": item.status == "active" and item.ends_on < subscription.today()}


@admin_router.get("")
def list_user_subscriptions(db: Session = Depends(get_db), _: Admin = Depends(roles.CAN_ASSIGN_ROLES)):
    items = (db.query(UserSubscription, User).join(User, User.id == UserSubscription.user_id)
             .order_by(UserSubscription.id.desc()).limit(200).all())
    return {"catalog": [o.view() for o in tariffs.OFFERS.values()], "items": [_view(i, u) for i, u in items]}


class Grant(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account: str = Field(min_length=1, max_length=254)  # почта или имя пользователя
    code: str = Field(max_length=64)
    document: str = Field(min_length=1, max_length=120)  # основание: счёт, договор, пилот


def _account(db: Session, value: str) -> Optional[User]:
    value = value.strip()
    found = db.query(User).filter(or_(func.lower(User.email) == value.lower(), User.username == value)).all()
    # Имя одного может совпасть с почтой другого — почта однозначнее.
    by_email = [u for u in found if u.email.lower() == value.lower()]
    return (by_email or found or [None])[0]


@admin_router.post("", status_code=201)
def grant(body: Grant, db: Session = Depends(get_db), admin: Admin = Depends(roles.CAN_ASSIGN_ROLES)):
    offer = tariffs.OFFERS.get(body.code)
    if offer is None:
        raise HTTPException(status_code=422, detail={"code": "unknown_tariff"})
    document = body.document.strip()
    if not document:
        raise HTTPException(status_code=422, detail="Укажите основание")
    found = _account(db, body.account)
    if found is None:
        raise HTTPException(status_code=404, detail={"code": "no_account"})
    # Два одновременных продления не займут один и тот же срок.
    user = db.query(User).filter(User.id == found.id).with_for_update().one()
    if roles.role_of(db, user.id) != offer.plan:
        raise HTTPException(status_code=409, detail={"code": "wrong_role"})
    starts_on, ends_on = subscription.personal_period(db, user.id, offer.plan, offer.months)
    item = UserSubscription(user_id=user.id, plan=offer.plan, months=offer.months, starts_on=starts_on,
                            ends_on=ends_on, document=document, granted_by_admin_id=admin.id)
    db.add(item)
    db.commit()
    return _view(item, user)


@admin_router.post("/{item_id}/cancel")
def cancel(item_id: int, db: Session = Depends(get_db), _: Admin = Depends(roles.CAN_ASSIGN_ROLES)):
    item = db.get(UserSubscription, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Подписка не найдена")
    if item.status != "cancelled":
        item.status, item.cancelled_at = "cancelled", datetime.utcnow()
        db.commit()
    return _view(item, db.get(User, item.user_id))
