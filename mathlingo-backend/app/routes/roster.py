"""
Список группы: загрузка одним действием, персональные приглашения и приглашения
в приложении (ВКР-13, docs/ROLES.md). Флаг teacher_accounts.

Существующий аккаунт не присоединяется молча: преподавателем может назваться кто
угодно, а после вступления он видит успеваемость. Ученик подтверждает сам.
"""
import logging
import os
import secrets
import smtplib
from datetime import datetime, timedelta
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.models import GroupInvite, GroupOwner, GroupRoster, StudentGroup, User
from app.routes import teacher as groups
from app.services import email, rate_limit, roster
from app.services.feature_flags import require_feature

router = APIRouter(prefix="/api", tags=["roster"], dependencies=[Depends(require_feature("teacher_accounts"))])

LINK_DAYS = 30
STUCK_AFTER = timedelta(minutes=10)
logger = logging.getLogger("mathlingo.security")


class ListBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=roster.MAX_CHARS)


class NewGroupBody(ListBody):
    name: str = Field(min_length=1, max_length=120)


def _parsed(content: str):
    entries, errors = roster.parse(content)
    if len(entries) > roster.MAX_ROWS:
        raise HTTPException(status_code=422, detail={"code": "too_many", "limit": roster.MAX_ROWS})
    if not entries:
        raise HTTPException(status_code=422, detail={"code": "no_addresses", "errors": errors[:50]})
    return entries, errors


def _new_link(db: Session, row: GroupRoster, author_id: int) -> str:
    """Новая персональная ссылка; прежняя перестаёт действовать."""
    if row.invite_id is not None:
        old = db.get(GroupInvite, row.invite_id)
        if old is not None:
            old.revoked_at = old.revoked_at or datetime.utcnow()
    code = secrets.token_urlsafe(24)
    invite = GroupInvite(group_id=row.group_id, code_hash=groups._hash(code), created_by_user_id=author_id,
                         expires_at=datetime.utcnow() + timedelta(days=LINK_DAYS))
    db.add(invite)
    db.flush()
    row.invite_id = invite.id
    return code


def _import(db: Session, request: Request, background: BackgroundTasks, teacher: User, group: StudentGroup,
            entries, errors) -> dict:
    mail = email.email_configured()
    created = roster.add(db, group, entries, "pending" if mail else "none")
    # Без почты ссылки отдаются один раз, чтобы преподаватель раздал их сам.
    links = [] if mail else [{"email": r.email, "name": r.name, "code": _new_link(db, r, teacher.id)}
                             for r in created if r.user_id is None]
    db.commit()
    waiting = [r.id for r in created if r.email_status == "pending"]
    if waiting:
        background.add_task(send_invitations, db.get_bind(), request, teacher.id, group.id, waiting)
    return {"group": groups._group_detail(db, teacher, group), "added": len(created),
            "known": len(entries) - len(created), "errors": errors[:50], "links": links}


@router.post("/teacher/groups/import", status_code=201)
def create_group_from_list(body: NewGroupBody, request: Request, background: BackgroundTasks,
                           teacher: User = Depends(groups.current_teacher), db: Session = Depends(get_db)):
    entries, errors = _parsed(body.content)
    group = StudentGroup(name=groups._clean_name(body.name))
    db.add(group)
    db.flush()
    db.add(GroupOwner(group_id=group.id, teacher_user_id=teacher.id))
    db.flush()
    return _import(db, request, background, teacher, group, entries, errors)


@router.post("/teacher/groups/{group_id}/roster")
def add_to_list(group_id: int, body: ListBody, request: Request, background: BackgroundTasks,
                teacher: User = Depends(groups.current_teacher), db: Session = Depends(get_db)):
    group = groups._own_group(db, teacher, group_id)
    if group.archived_at is not None:
        raise HTTPException(status_code=409, detail="Группа в архиве")
    entries, errors = _parsed(body.content)
    return _import(db, request, background, teacher, group, entries, errors)


class SendBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ids: Optional[List[int]] = Field(default=None, max_length=roster.MAX_ROWS)


@router.post("/teacher/groups/{group_id}/roster/send")
def send_list(group_id: int, body: SendBody, request: Request, background: BackgroundTasks,
              teacher: User = Depends(groups.current_teacher), db: Session = Depends(get_db)):
    """Без ids — всем, кому письмо ещё не ушло; с ids — этим, в том числе повторно."""
    group = groups._own_group(db, teacher, group_id)
    if group.archived_at is not None:
        raise HTTPException(status_code=409, detail="Группа в архиве")
    if not email.email_configured():
        raise HTTPException(status_code=409, detail={"code": "email_not_configured",
                                                     "message": "Отправка писем не настроена"})
    stale = datetime.utcnow() - STUCK_AFTER
    query = db.query(GroupRoster).filter(
        GroupRoster.group_id == group.id, GroupRoster.user_id.is_(None),
        or_(GroupRoster.email_status != "sending", GroupRoster.status_at < stale))
    query = query.filter(GroupRoster.id.in_(body.ids) if body.ids is not None else GroupRoster.email_status != "sent")
    rows = query.all()
    for row in rows:
        row.email_status, row.status_at = "pending", datetime.utcnow()
    db.commit()
    if rows:
        background.add_task(send_invitations, db.get_bind(), request, teacher.id, group.id, [r.id for r in rows])
    return groups._group_detail(db, teacher, group)


def send_invitations(bind, request: Request, teacher_id: int, group_id: int, ids: list[int]) -> None:
    """
    Фоновая отправка по одному письму. Не дошедшее до очереди остаётся «ожидает
    отправки»: лимит, недоступный сервер или перезапуск ничего не теряют.
    """
    provider = email.smtp_provider()
    if provider is None:
        return
    base = (os.getenv("FRONTEND_BASE_URL") or "http://localhost:5173").rstrip("/")
    with Session(bind=bind) as db:
        teacher, group = db.get(User, teacher_id), db.get(StudentGroup, group_id)
        if teacher is None or group is None:
            return
        for row_id in ids:
            claimed = (db.query(GroupRoster)
                       .filter(GroupRoster.id == row_id, GroupRoster.email_status == "pending",
                               GroupRoster.user_id.is_(None))
                       .update({"email_status": "sending", "status_at": datetime.utcnow()},
                               synchronize_session=False))
            db.commit()
            if not claimed:
                continue
            row = db.get(GroupRoster, row_id)

            def finish(status: str, keep_link: bool = False) -> None:
                if not keep_link and status != "pending" and row.invite_id is not None:
                    invite = db.get(GroupInvite, row.invite_id)
                    if invite is not None:
                        invite.revoked_at = datetime.utcnow()
                row.email_status, row.status_at = status, datetime.utcnow()
                db.commit()

            try:
                rate_limit.check(request, [(rate_limit.ROSTER_EMAIL_PER_TEACHER, str(teacher.id))])
            except HTTPException:
                finish("pending")
                return
            try:
                rate_limit.check(request, [(rate_limit.INVITE_EMAIL_PER_ADDRESS, row.email)])
            except HTTPException:
                finish("failed", keep_link=True)
                continue
            code = _new_link(db, row, teacher.id)
            db.commit()
            text = (f"{groups._plain(teacher.username)} приглашает вас в группу "
                    f"«{groups._plain(group.name)}» на MathLingo.\n\n"
                    f"Ваша личная ссылка (действует {LINK_DAYS} дней):\n{base}/join#code={code}\n\n"
                    "Если вы не ждали этого письма, просто проигнорируйте его.")
            try:
                provider.send(to=row.email, subject="Приглашение в группу MathLingo", body=text)
            except (smtplib.SMTPConnectError, smtplib.SMTPServerDisconnected, smtplib.SMTPAuthenticationError) as e:
                logger.warning("roster_email_stopped error=%s", type(e).__name__)
                finish("failed")
                return
            except smtplib.SMTPException as e:  # отказ касается одного письма
                logger.warning("roster_email_failed error=%s", type(e).__name__)
                finish("failed")
                continue
            except OSError as e:  # сервер не отвечает
                logger.warning("roster_email_stopped error=%s", type(e).__name__)
                finish("failed")
                return
            finish("sent", keep_link=True)


def _own_row(db: Session, group: StudentGroup, row_id: int) -> GroupRoster:
    row = db.get(GroupRoster, row_id)
    if row is None or row.group_id != group.id:
        raise HTTPException(status_code=404, detail="В списке нет такой строки")
    return row


@router.post("/teacher/groups/{group_id}/roster/{row_id}/link")
def personal_link(group_id: int, row_id: int, teacher: User = Depends(groups.current_teacher),
                  db: Session = Depends(get_db)):
    group = groups._own_group(db, teacher, group_id)
    if group.archived_at is not None:
        raise HTTPException(status_code=409, detail="Группа в архиве")
    row = _own_row(db, group, row_id)
    if row.user_id is not None:
        raise HTTPException(status_code=409, detail={"code": "already_joined"})
    code = _new_link(db, row, teacher.id)
    db.commit()
    return {"email": row.email, "name": row.name, "code": code}


@router.delete("/teacher/groups/{group_id}/roster/{row_id}")
def remove_from_list(group_id: int, row_id: int, teacher: User = Depends(groups.current_teacher),
                     db: Session = Depends(get_db)):
    group = groups._own_group(db, teacher, group_id)
    row = _own_row(db, group, row_id)
    if row.invite_id is not None:
        invite = db.get(GroupInvite, row.invite_id)
        if invite is not None:
            invite.revoked_at = invite.revoked_at or datetime.utcnow()
    db.delete(row)  # членство остаётся: из группы убирают отдельным действием
    db.commit()
    return groups._group_detail(db, teacher, group)


# ------------------------------------------------------------------ ученик

def _invitations(db: Session, user: User) -> list[tuple[GroupRoster, StudentGroup, User, str]]:
    if groups.role_of(db, user.id) != "student":
        return []
    out = []
    for row in roster.waiting_for(db, user):
        found = groups._group_with_teacher(db, row.group_id)
        if found is None:
            continue
        group, teacher = found
        state = groups._membership_state(db, user, group)
        if state != "already_member":
            out.append((row, group, teacher, state))
    return out


def _view(found) -> dict:
    return {"invitations": [{"id": row.id, "group": group.name, "teacher": teacher.username, "state": state}
                            for row, group, teacher, state in found]}


@router.get("/account/invitations")
def my_invitations(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _view(_invitations(db, user))


def _mine(db: Session, user: User, row_id: int):
    for row, group, teacher, state in _invitations(db, user):
        if row.id == row_id:
            return row, group
    raise HTTPException(status_code=404, detail="Приглашение не найдено")


@router.post("/account/invitations/{row_id}/accept")
def accept_invitation(row_id: int, request: Request, user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    rate_limit.check(request, [(rate_limit.INVITE_PER_ACCOUNT, str(user.id))])
    _, group = _mine(db, user, row_id)
    groups._join(db, user, group)
    roster.mark_joined(db, group, user)
    return _view(_invitations(db, user))


@router.post("/account/invitations/{row_id}/decline")
def decline_invitation(row_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    row, _ = _mine(db, user, row_id)
    row.declined_at = datetime.utcnow()
    db.commit()
    return _view(_invitations(db, user))
