# app/routes/teacher.py
"""
Роли пользователей и кабинеты преподавателя и вуза (docs/ROLES.md, ВКР-02).

  /api/account/…           своя роль; своя группа и выход из неё
  /api/teacher/…           преподаватель: только свои группы и их назначения
  /api/university/…        представитель вуза: группы преподавателей своей организации
  /api/invites/…           ученик: посмотреть и принять приглашение
  /admin/learning/…        superadmin назначает роль и подключает преподавателей к вузу

Всё закрыто флагом teacher_accounts, и он проверяется до первого обращения к
новым таблицам. Роль читается из БД при каждом запросе — в токене ученика её
нет (claim role там означает сотрудника). Чужой объект — 404, чтобы по номерам
нельзя было узнать, что он есть.
"""
import hashlib
import logging
import os
import re
import secrets
import smtplib
from datetime import datetime, timedelta
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_role
from app.database import get_db
from app.models import (
    Admin, Assignment, AssignmentAuthor, GroupInvite, GroupOwner, LearningMap, Organization,
    OrganizationTeacher, StudentGroup, StudentGroupMember, User, UserRole,
)
from app.routes import learning as staff_learning
from app.services import (
    catalog, email, game_catalog, game_registry, learning, notifications, rate_limit, roster, subscription,
    topic_assignments,
)
from app.services.feature_flags import require_feature

FEATURE = [Depends(require_feature("teacher_accounts"))]

account_router = APIRouter(prefix="/api", tags=["roles"], dependencies=FEATURE)
teacher_router = APIRouter(prefix="/api/teacher", tags=["teacher"], dependencies=FEATURE)
university_router = APIRouter(prefix="/api/university", tags=["university"], dependencies=FEATURE)
admin_router = APIRouter(prefix="/admin/learning", tags=["admin_roles"], dependencies=FEATURE)

CAN_ASSIGN_ROLES = require_role("superadmin")
INVITE_DAYS = 14
MAX_EMAILS = 20
logger = logging.getLogger("mathlingo.security")


def role_of(db: Session, user_id: int) -> str:
    row = db.get(UserRole, user_id)
    return row.role if row else "student"


def _require(role: str):
    def dependency(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
        if role_of(db, user.id) != role:
            raise HTTPException(status_code=403, detail={"code": "wrong_role", "message": "Нет доступа"})
        return user
    return dependency


current_teacher = _require("teacher")
current_representative = _require("university")


def subscription_required() -> HTTPException:
    return HTTPException(status_code=403, detail={"code": "subscription_required",
                                                  "message": "Нужен тариф преподавателя или подписка вуза"})


def paying_teacher(teacher: User = Depends(current_teacher), db: Session = Depends(get_db)) -> User:
    """Преподаватель, которому можно заводить новое: группы, приглашения, задания (ВКР-07).
    Читать, отзывать, архивировать и убирать участников можно и без тарифа."""
    if not subscription.teaching_allowed(db, teacher):
        raise subscription_required()
    return teacher


@account_router.get("/account/role")
def my_role(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"role": role_of(db, user.id)}


def _own_membership(db: Session, user: User):
    return db.query(StudentGroupMember).filter(StudentGroupMember.user_id == user.id).first()


@account_router.get("/account/group")
def my_group(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    member = _own_membership(db, user)
    if member is None:
        return {"group": None}
    group = db.get(StudentGroup, member.group_id)
    owner = db.get(GroupOwner, member.group_id)
    teacher = db.get(User, owner.teacher_user_id) if owner else None
    # Из группы, собранной сотрудниками, ученик сам не выходит.
    return {"group": {"name": group.name, "teacher": teacher.username if teacher else None,
                      "can_leave": owner is not None}}


@account_router.post("/account/group/leave")
def leave_group(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    member = _own_membership(db, user)
    if member is None:
        raise HTTPException(status_code=404, detail="Вы не состоите в группе")
    if db.get(GroupOwner, member.group_id) is None:
        raise HTTPException(status_code=409, detail={"code": "staff_group",
                                                     "message": "Эту группу ведёт команда MathLingo"})
    # Попытки и прогресс по назначениям остаются у ученика.
    db.delete(member)
    db.commit()
    return {"group": None}


# ===========================================================================
# Преподаватель
# ===========================================================================

def _own_group(db: Session, teacher: User, group_id: int) -> StudentGroup:
    group = (db.query(StudentGroup).join(GroupOwner, GroupOwner.group_id == StudentGroup.id)
             .filter(StudentGroup.id == group_id, GroupOwner.teacher_user_id == teacher.id).first())
    if group is None:
        raise HTTPException(status_code=404, detail="Группа не найдена")
    return group


def _group_assignments(db: Session, group_id: int) -> list[Assignment]:
    return (db.query(Assignment)
            .filter(Assignment.target_type == "group", Assignment.target_id == group_id,
                    Assignment.status == "active")
            .order_by(Assignment.created_at.desc(), Assignment.id.desc()).all())


def _member_ids(db: Session, group_id: int) -> list[int]:
    return [i for (i,) in db.query(StudentGroupMember.user_id).filter(StudentGroupMember.group_id == group_id)]


def _personal_assignments(db: Session, group_id: int, teacher_id: int) -> list[list[Assignment]]:
    """
    Личные назначения преподавателя нынешним ученикам группы. Выданные одним
    действием — одна пачка: у них общее время создания.
    """
    rows = (db.query(Assignment)
            .join(AssignmentAuthor, AssignmentAuthor.assignment_id == Assignment.id)
            .join(StudentGroupMember, StudentGroupMember.user_id == Assignment.target_id)
            .filter(AssignmentAuthor.user_id == teacher_id, StudentGroupMember.group_id == group_id,
                    Assignment.target_type == "user", Assignment.status == "active")
            .order_by(Assignment.created_at.desc(), Assignment.id).all())
    batches: dict[tuple, list[Assignment]] = {}
    for a in rows:
        batches.setdefault((a.content_type, a.content_id, a.created_at), []).append(a)
    return list(batches.values())


def _group_brief(db: Session, group: StudentGroup, teacher_id: Optional[int] = None) -> dict:
    """teacher_id — считать и личные назначения; вузу учеников не показываем."""
    personal = _personal_assignments(db, group.id, teacher_id) if teacher_id else []
    return {
        "id": group.id, "name": group.name, "description": group.description,
        "archived": group.archived_at is not None,
        "member_count": db.query(StudentGroupMember).filter(StudentGroupMember.group_id == group.id).count(),
        "active_assignments": len(_group_assignments(db, group.id)) + len(personal),
    }


def _invite_view(invite: GroupInvite) -> dict:
    return {"id": invite.id, "created_at": invite.created_at, "expires_at": invite.expires_at}


def _entry(a: Assignment, problem, recipients: int, completed: int, own: bool, **extra) -> dict:
    return {"id": a.id, "title": a.title, "content_type": a.content_type, "due_at": a.due_at,
            "recipients": recipients, "completed": completed, "problem": problem, "own": own, **extra}


def _assignment_views(db: Session, assignments: list[Assignment], own: set[int], members: list[int]) -> list[dict]:
    """Сводка без имён; own — назначения, которые смотрящий может отозвать."""
    topics = topic_assignments.Topics(db, assignments, members)
    out = []
    for a in assignments:
        s = staff_learning._assignment_summary(db, a, topics)
        out.append(_entry(a, s["problem"], s["recipients"], s["completed"], a.id in own))
    return out


def _state(view: dict) -> str:
    """Что видит преподаватель по одному ученику."""
    if view["status"] in ("completed", "unavailable"):
        return view["status"]
    return view.get("state") or ("in_progress" if view["done_count"] else "not_started")


def _group_detail(db: Session, teacher: User, group: StudentGroup) -> dict:
    users = (db.query(User).join(StudentGroupMember, StudentGroupMember.user_id == User.id)
             .filter(StudentGroupMember.group_id == group.id).order_by(User.username).all())
    ids = [u.id for u in users]
    by_id = {u.id: u for u in users}
    batches = [[a] for a in _group_assignments(db, group.id)] + _personal_assignments(db, group.id, teacher.id)
    batches.sort(key=lambda rows: (rows[0].created_at, rows[0].id), reverse=True)
    own = {row.assignment_id for row in db.query(AssignmentAuthor).filter(AssignmentAuthor.user_id == teacher.id)}
    topics = topic_assignments.Topics(db, [rows[0] for rows in batches], ids)
    totals = {i: [0, 0] for i in ids}  # выполнено, всего
    summaries = []
    for rows in batches:
        first = rows[0]
        personal = first.target_type == "user"
        targets = {a.target_id: a for a in rows} if personal else dict.fromkeys(ids, first)
        students = []
        for user_id in ids:
            if user_id not in targets:
                continue
            view = learning.assignment_view(db, targets[user_id], user_id, topics)
            totals[user_id][0] += view["status"] == "completed"
            totals[user_id][1] += 1
            students.append({"id": user_id, "username": by_id[user_id].username, "state": _state(view),
                             "completed_at": view["completed_at"]})
        summaries.append(_entry(
            first, learning.required_stages(db, first, topics)[1], len(students),
            sum(s["state"] == "completed" for s in students), first.id in own,
            personal=personal, students=students))
    # Почту преподавателю не отдаём: ученик соглашался показать имя и выполнение.
    members = [{"id": u.id, "username": u.username,
                "assignments_done": totals[u.id][0], "assignments_total": totals[u.id][1]} for u in users]
    invites = (db.query(GroupInvite)
               .filter(GroupInvite.group_id == group.id, GroupInvite.revoked_at.is_(None),
                       GroupInvite.expires_at > datetime.utcnow())
               .order_by(GroupInvite.id.desc()).all())
    return {**_group_brief(db, group, teacher.id), "members": members, "assignments": summaries,
            # Персональные приглашения из списка видны в самом списке.
            "invites": [_invite_view(i) for i in invites if i.id not in roster.personal_invite_ids(db, group.id)],
            "roster": roster.view(db, group), "email_available": email.email_configured()}


class GroupBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)


def _clean_name(value: str) -> str:
    name = value.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Название группы пустое")
    return name


@teacher_router.get("/groups")
def my_groups(teacher: User = Depends(current_teacher), db: Session = Depends(get_db)):
    groups = (db.query(StudentGroup).join(GroupOwner, GroupOwner.group_id == StudentGroup.id)
              .filter(GroupOwner.teacher_user_id == teacher.id)
              .order_by(StudentGroup.archived_at.isnot(None), StudentGroup.name).all())
    return [_group_brief(db, g, teacher.id) for g in groups]


@teacher_router.post("/groups", status_code=201)
def create_group(body: GroupBody, teacher: User = Depends(paying_teacher), db: Session = Depends(get_db)):
    group = StudentGroup(name=_clean_name(body.name), description=body.description)
    db.add(group)
    db.flush()
    db.add(GroupOwner(group_id=group.id, teacher_user_id=teacher.id))
    db.commit()
    return _group_detail(db, teacher, group)


@teacher_router.get("/groups/{group_id}")
def get_group(group_id: int, teacher: User = Depends(current_teacher), db: Session = Depends(get_db)):
    return _group_detail(db, teacher, _own_group(db, teacher, group_id))


@teacher_router.put("/groups/{group_id}")
def update_group(group_id: int, body: GroupBody, teacher: User = Depends(current_teacher),
                 db: Session = Depends(get_db)):
    group = _own_group(db, teacher, group_id)
    group.name = _clean_name(body.name)
    group.description = body.description
    db.commit()
    return _group_detail(db, teacher, group)


@teacher_router.post("/groups/{group_id}/archive")
def archive_group(group_id: int, teacher: User = Depends(current_teacher), db: Session = Depends(get_db)):
    group = _own_group(db, teacher, group_id)
    group.archived_at = group.archived_at or datetime.utcnow()
    db.commit()
    return _group_detail(db, teacher, group)


@teacher_router.post("/groups/{group_id}/restore")
def restore_group(group_id: int, teacher: User = Depends(current_teacher), db: Session = Depends(get_db)):
    group = _own_group(db, teacher, group_id)
    group.archived_at = None
    db.commit()
    return _group_detail(db, teacher, group)


@teacher_router.delete("/groups/{group_id}/members/{user_id}")
def remove_member(group_id: int, user_id: int, teacher: User = Depends(current_teacher),
                  db: Session = Depends(get_db)):
    group = _own_group(db, teacher, group_id)
    removed = db.query(StudentGroupMember).filter(
        StudentGroupMember.group_id == group.id, StudentGroupMember.user_id == user_id).delete()
    if not removed:
        raise HTTPException(status_code=404, detail="Ученика нет в группе")
    db.commit()
    return _group_detail(db, teacher, group)


# ------------------------------------------------------------------ приглашения

def _hash(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


@teacher_router.post("/groups/{group_id}/invites", status_code=201)
def create_invite(group_id: int, teacher: User = Depends(paying_teacher), db: Session = Depends(get_db)):
    group = _own_group(db, teacher, group_id)
    if group.archived_at is not None:
        raise HTTPException(status_code=409, detail="Группа в архиве")
    code = secrets.token_urlsafe(24)
    invite = GroupInvite(group_id=group.id, code_hash=_hash(code), created_by_user_id=teacher.id,
                         expires_at=datetime.utcnow() + timedelta(days=INVITE_DAYS))
    db.add(invite)
    db.commit()
    # Код показывается один раз: в базе остаётся только хеш.
    return {**_invite_view(invite), "code": code}


def _plain(value: str) -> str:
    """Название и имя в письме: без переводов строк и без того, что почта превратит в ссылку."""
    value = re.sub(r"\S*://\S*", " ", value)
    value = re.sub(r"(?<=\w)[.@](?=\w)", " ", value)
    return " ".join(value.split())[:60]


class InviteEmails(BaseModel):
    model_config = ConfigDict(extra="forbid")
    emails: List[EmailStr] = Field(min_length=1, max_length=MAX_EMAILS)


@teacher_router.post("/groups/{group_id}/invites/email")
def email_invites(group_id: int, body: InviteEmails, request: Request,
                  teacher: User = Depends(paying_teacher), db: Session = Depends(get_db)):
    """
    Одно приглашение на отправку, письмо каждому адресу отдельно. Зарегистрирован
    ли адрес, не проверяется, поэтому ответ не зависит от этого.
    """
    group = _own_group(db, teacher, group_id)
    if group.archived_at is not None:
        raise HTTPException(status_code=409, detail="Группа в архиве")
    provider = email.smtp_provider()
    if provider is None:
        raise HTTPException(status_code=409, detail={"code": "email_not_configured",
                                                     "message": "Отправка писем не настроена"})
    addresses = list(dict.fromkeys(a.lower() for a in body.emails))
    for _ in addresses:  # лимит считается по письмам, а не по запросам
        rate_limit.check(request, [(rate_limit.INVITE_EMAIL_PER_TEACHER, str(teacher.id))])

    code = secrets.token_urlsafe(24)
    invite = GroupInvite(group_id=group.id, code_hash=_hash(code), created_by_user_id=teacher.id,
                         expires_at=datetime.utcnow() + timedelta(days=INVITE_DAYS))
    db.add(invite)
    db.commit()

    base = (os.getenv("FRONTEND_BASE_URL") or "http://localhost:5173").rstrip("/")
    text = (f"{_plain(teacher.username)} приглашает вас в группу «{_plain(group.name)}» на MathLingo.\n\n"
            f"Откройте ссылку (действует {INVITE_DAYS} дней):\n{base}/join#code={code}\n\n"
            "Если вы не ждали этого письма, просто проигнорируйте его.")
    sent, failed = [], []
    broken = False  # сервер не отвечает — остальные не пытаемся, чтобы не висеть
    for address in addresses:
        try:
            if broken:
                raise ConnectionError("skipped")
            rate_limit.check(request, [(rate_limit.INVITE_EMAIL_PER_ADDRESS, address)])
            provider.send(to=address, subject="Приглашение в группу MathLingo", body=text)
            sent.append(address)
        except HTTPException:  # на этот адрес сегодня уже писали
            failed.append(address)
        except smtplib.SMTPRecipientsRefused:  # отклонён один адрес, остальные пробуем
            failed.append(address)
        except Exception as e:  # noqa: BLE001 — текст письма и адрес в лог не идут
            failed.append(address)
            # SMTPException наследует OSError: прочие отказы сервера касаются одного письма.
            unreachable = (smtplib.SMTPConnectError, smtplib.SMTPServerDisconnected, smtplib.SMTPAuthenticationError)
            broken = broken or isinstance(e, unreachable) or (
                isinstance(e, OSError) and not isinstance(e, smtplib.SMTPException))
            if str(e) != "skipped":
                logger.warning("invite_email_failed error=%s", type(e).__name__)
    if not sent:
        invite.revoked_at = datetime.utcnow()
        db.commit()
    return {"sent": sent, "failed": failed, "group": _group_detail(db, teacher, group)}


@teacher_router.delete("/groups/{group_id}/invites/{invite_id}")
def revoke_invite(group_id: int, invite_id: int, teacher: User = Depends(current_teacher),
                  db: Session = Depends(get_db)):
    group = _own_group(db, teacher, group_id)
    invite = db.get(GroupInvite, invite_id)
    if invite is None or invite.group_id != group.id:
        raise HTTPException(status_code=404, detail="Приглашение не найдено")
    invite.revoked_at = invite.revoked_at or datetime.utcnow()
    db.commit()
    return _group_detail(db, teacher, group)


# ------------------------------------------------------------------ назначения

class TeacherAssignment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content_type: Literal["game", "map", "topic"]
    content_id: str = Field(min_length=1, max_length=64)
    note: Optional[str] = Field(default=None, max_length=1000)
    due_at: Optional[datetime] = None
    # Только темы и только преподаватель: отдельным ученикам группы вместо всей.
    student_ids: Optional[List[int]] = Field(default=None, min_length=1, max_length=500)


def _catalog(db: Session) -> list[dict]:
    games = [{"content_type": "game", "content_id": g["id"], "title": g["title"]}
             for g in game_catalog.get_catalog() if game_registry.is_available(db, g["id"])]
    maps = [{"content_type": "map", "content_id": str(m.id), "title": m.title}
            for m in db.query(LearningMap).filter(LearningMap.status == "published").order_by(LearningMap.title)]
    topics = [{"content_type": "topic", "content_id": str(skill.id), "title": skill.name, "section": subject.name}
              for skill, subject, _, _ in catalog.available(db)]
    return topics + maps + games


def _assign_students(db: Session, group: StudentGroup, body: TeacherAssignment, author: User) -> None:
    """Тема отдельным ученикам: по назначению на каждого, одной пачкой."""
    if body.content_type != "topic":
        raise HTTPException(status_code=422, detail="Отдельным ученикам назначаются только темы")
    if group.archived_at is not None:
        raise HTTPException(status_code=409, detail="Группа в архиве")
    wanted = list(dict.fromkeys(body.student_ids))
    if set(wanted) - set(_member_ids(db, group.id)):
        raise HTTPException(status_code=404, detail="Ученик не найден в группе")
    title = staff_learning.topic_title(db, body.content_id)
    same = [Assignment.status == "active", Assignment.content_type == body.content_type,
            Assignment.content_id == body.content_id]
    whole = db.query(Assignment.id).filter(
        *same, Assignment.target_type == "group", Assignment.target_id == group.id).first()
    # Назначения прежнего преподавателя скрыты от ученика и новому не мешают.
    have = {i for (i,) in db.query(Assignment.target_id)
            .join(AssignmentAuthor, AssignmentAuthor.assignment_id == Assignment.id)
            .filter(*same, Assignment.target_type == "user", Assignment.target_id.in_(wanted),
                    AssignmentAuthor.user_id == author.id)}
    fresh = [i for i in wanted if i not in have]
    if whole or not fresh:
        raise HTTPException(status_code=409, detail={"code": "duplicate", "message": "Такое назначение уже действует"})
    now = datetime.utcnow()
    due = staff_learning._naive_utc(body.due_at)
    rows = [Assignment(target_type="user", target_id=i, content_type="topic", content_id=body.content_id,
                       title=title, note=body.note, due_at=due, status="active", created_at=now) for i in fresh]
    db.add_all(rows)
    db.flush()
    db.add_all([AssignmentAuthor(assignment_id=a.id, user_id=author.id) for a in rows])
    db.commit()
    notifications.notify_many(db, fresh, "assignment_new",
                              {"title": title, "due_at": due.isoformat() if due else None},
                              link="/learning", dedupe_prefix=f"assignment:{rows[0].id}")


def _assign(db: Session, group: StudentGroup, body: TeacherAssignment, author: User) -> None:
    request = staff_learning.AssignmentCreate(
        target_type="group", target_id=group.id, **body.model_dump(exclude={"student_ids"}))
    a = staff_learning.new_assignment(db, request, None)
    db.flush()
    db.add(AssignmentAuthor(assignment_id=a.id, user_id=author.id))
    db.commit()
    db.refresh(a)
    staff_learning._notify_assignment(db, a)


def _withdraw(db: Session, group: StudentGroup, assignment_id: int, authors: set[int],
              personal_of: Optional[int] = None) -> None:
    a = db.get(Assignment, assignment_id)
    author = db.get(AssignmentAuthor, assignment_id)
    # Назначения сотрудников видны, но не отзываются: у них нет автора.
    if a is None or author is None:
        raise HTTPException(status_code=404, detail="Назначение не найдено")
    if a.target_type == "group" and a.target_id == group.id and author.user_id in authors:
        rows = [a]
    elif a.target_type == "user" and author.user_id == personal_of and a.target_id in _member_ids(db, group.id):
        # Пачка отзывается целиком, включая вышедших из группы: иначе после
        # возвращения задание ожило бы. Перешедших в другую группу этого же
        # преподавателя не трогаем — там задание остаётся.
        elsewhere = (db.query(StudentGroupMember.user_id)
                     .join(GroupOwner, GroupOwner.group_id == StudentGroupMember.group_id)
                     .filter(GroupOwner.teacher_user_id == personal_of, StudentGroupMember.group_id != group.id))
        rows = (db.query(Assignment)
                .join(AssignmentAuthor, AssignmentAuthor.assignment_id == Assignment.id)
                .filter(AssignmentAuthor.user_id == personal_of, Assignment.target_type == "user",
                        Assignment.target_id.not_in(elsewhere),
                        Assignment.content_type == a.content_type, Assignment.content_id == a.content_id,
                        Assignment.created_at == a.created_at).all())
    else:
        raise HTTPException(status_code=404, detail="Назначение не найдено")
    now = datetime.utcnow()
    for row in rows:
        if row.status == "active":
            row.status = "withdrawn"
            row.withdrawn_at = now
    db.commit()


@teacher_router.get("/catalog")
def teacher_catalog(_: User = Depends(current_teacher), db: Session = Depends(get_db)):
    return _catalog(db)


@teacher_router.post("/groups/{group_id}/assignments", status_code=201)
def create_assignment(group_id: int, body: TeacherAssignment, teacher: User = Depends(paying_teacher),
                      db: Session = Depends(get_db)):
    group = _own_group(db, teacher, group_id)
    if body.student_ids is None:
        _assign(db, group, body, teacher)
    else:
        _assign_students(db, group, body, teacher)
    return _group_detail(db, teacher, group)


@teacher_router.post("/groups/{group_id}/assignments/{assignment_id}/withdraw")
def withdraw_assignment(group_id: int, assignment_id: int, teacher: User = Depends(current_teacher),
                        db: Session = Depends(get_db)):
    group = _own_group(db, teacher, group_id)
    _withdraw(db, group, assignment_id, {teacher.id}, personal_of=teacher.id)
    return _group_detail(db, teacher, group)


# ===========================================================================
# Вуз
# ===========================================================================

@university_router.get("/groups")
def organization_groups(user: User = Depends(current_representative), db: Session = Depends(get_db)):
    organization = db.query(Organization).filter(Organization.representative_user_id == user.id).first()
    if organization is None:
        return {"organization": None, "teachers": []}
    teachers = (db.query(User)
                .join(OrganizationTeacher, OrganizationTeacher.teacher_user_id == User.id)
                .join(UserRole, UserRole.user_id == User.id)
                .filter(OrganizationTeacher.organization_id == organization.id, UserRole.role == "teacher")
                .order_by(User.username).all())
    out = []
    for t in teachers:
        groups = (db.query(StudentGroup).join(GroupOwner, GroupOwner.group_id == StudentGroup.id)
                  .filter(GroupOwner.teacher_user_id == t.id).order_by(StudentGroup.name).all())
        # Только сводка: список учеников представителю не отдаётся.
        out.append({"id": t.id, "username": t.username, "groups": [_group_brief(db, g) for g in groups]})
    return {"organization": {"id": organization.id, "name": organization.name}, "teachers": out}


def _organization_group(db: Session, representative: User, group_id: int) -> tuple[StudentGroup, User]:
    """Группа преподавателя своей организации и этот преподаватель. Всё прочее — 404."""
    row = (db.query(StudentGroup, User)
           .join(GroupOwner, GroupOwner.group_id == StudentGroup.id)
           .join(User, User.id == GroupOwner.teacher_user_id)
           .join(OrganizationTeacher, OrganizationTeacher.teacher_user_id == User.id)
           .join(Organization, Organization.id == OrganizationTeacher.organization_id)
           .join(UserRole, UserRole.user_id == User.id)
           .filter(StudentGroup.id == group_id, Organization.representative_user_id == representative.id,
                   UserRole.role == "teacher")
           .first())
    if row is None:
        raise HTTPException(status_code=404, detail="Группа не найдена")
    return row[0], row[1]


def _organization_group_detail(db: Session, representative: User, group: StudentGroup, teacher: User) -> dict:
    # Список учеников не отдаётся: при вступлении им обещано, что имя видит преподаватель.
    assignments = _group_assignments(db, group.id)
    own = {row.assignment_id for row in db.query(AssignmentAuthor)
           .filter(AssignmentAuthor.user_id.in_([representative.id, teacher.id]))}
    return {**_group_brief(db, group), "teacher": teacher.username,
            "assignments": _assignment_views(db, assignments, own, _member_ids(db, group.id))}


@university_router.get("/catalog")
def organization_catalog(_: User = Depends(current_representative), db: Session = Depends(get_db)):
    return _catalog(db)


@university_router.get("/groups/{group_id}")
def organization_group(group_id: int, user: User = Depends(current_representative), db: Session = Depends(get_db)):
    return _organization_group_detail(db, user, *_organization_group(db, user, group_id))


@university_router.put("/groups/{group_id}")
def rename_organization_group(group_id: int, body: GroupBody, user: User = Depends(current_representative),
                              db: Session = Depends(get_db)):
    group, teacher = _organization_group(db, user, group_id)
    group.name = _clean_name(body.name)
    group.description = body.description
    db.commit()
    return _organization_group_detail(db, user, group, teacher)


@university_router.post("/groups/{group_id}/archive")
def archive_organization_group(group_id: int, user: User = Depends(current_representative),
                               db: Session = Depends(get_db)):
    group, teacher = _organization_group(db, user, group_id)
    group.archived_at = group.archived_at or datetime.utcnow()
    db.commit()
    return _organization_group_detail(db, user, group, teacher)


@university_router.post("/groups/{group_id}/restore")
def restore_organization_group(group_id: int, user: User = Depends(current_representative),
                               db: Session = Depends(get_db)):
    group, teacher = _organization_group(db, user, group_id)
    group.archived_at = None
    db.commit()
    return _organization_group_detail(db, user, group, teacher)


@university_router.post("/groups/{group_id}/assignments", status_code=201)
def assign_in_organization(group_id: int, body: TeacherAssignment, user: User = Depends(current_representative),
                           db: Session = Depends(get_db)):
    group, teacher = _organization_group(db, user, group_id)
    # Вуз назначает за преподавателя — нужна действующая подписка вуза.
    if subscription.tariffs_on(db, user):
        organization = db.query(Organization).filter(Organization.representative_user_id == user.id).one()
        if subscription.paid_until(db, organization.id) is None:
            raise subscription_required()
    if body.student_ids is not None:
        raise HTTPException(status_code=422, detail="Вуз назначает только всей группе")
    _assign(db, group, body, user)
    return _organization_group_detail(db, user, group, teacher)


@university_router.post("/groups/{group_id}/assignments/{assignment_id}/withdraw")
def withdraw_in_organization(group_id: int, assignment_id: int, user: User = Depends(current_representative),
                             db: Session = Depends(get_db)):
    group, teacher = _organization_group(db, user, group_id)
    _withdraw(db, group, assignment_id, {user.id, teacher.id})
    return _organization_group_detail(db, user, group, teacher)


# ===========================================================================
# Ученик: приглашение
# ===========================================================================

class InviteCode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=16, max_length=128)


def _invite_target(db: Session, code: str, user: User) -> tuple[StudentGroup, User]:
    """Группа и преподаватель по действующему коду. Любая причина отказа выглядит одинаково."""
    missing = HTTPException(status_code=404, detail={"code": "invite_invalid",
                                                     "message": "Приглашение недействительно или истекло"})
    invite = db.query(GroupInvite).filter(GroupInvite.code_hash == _hash(code)).first()
    if invite is None or invite.revoked_at is not None or invite.expires_at <= datetime.utcnow():
        raise missing
    if roster.taken_by_other(db, invite.id, user.id):  # персональная ссылка уже использована
        raise missing
    found = _group_with_teacher(db, invite.group_id)
    if found is None:
        raise missing
    return found


def _group_with_teacher(db: Session, group_id: int) -> Optional[tuple[StudentGroup, User]]:
    """Группа, в которую сейчас можно вступить, и её преподаватель."""
    group = db.get(StudentGroup, group_id)
    owner = db.get(GroupOwner, group_id)
    if group is None or group.archived_at is not None or owner is None:
        return None
    teacher = db.get(User, owner.teacher_user_id)
    if teacher is None or not teacher.is_active or role_of(db, teacher.id) != "teacher":
        return None
    return group, teacher


def _membership_state(db: Session, user: User, group: StudentGroup) -> str:
    if role_of(db, user.id) != "student":
        return "not_student"
    member = db.query(StudentGroupMember).filter(StudentGroupMember.user_id == user.id).first()
    if member is None:
        return "can_join"
    return "already_member" if member.group_id == group.id else "in_other_group"


def _invite_answer(group: StudentGroup, teacher: User, state: str) -> dict:
    return {"group": group.name, "teacher": teacher.username, "state": state}


@account_router.post("/invites/preview")
def preview_invite(body: InviteCode, request: Request, user: User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    rate_limit.check(request, [(rate_limit.INVITE_PER_ACCOUNT, str(user.id))])
    group, teacher = _invite_target(db, body.code, user)
    return _invite_answer(group, teacher, _membership_state(db, user, group))


@account_router.post("/invites/accept")
def accept_invite(body: InviteCode, request: Request, user: User = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    rate_limit.check(request, [(rate_limit.INVITE_PER_ACCOUNT, str(user.id))])
    group, teacher = _invite_target(db, body.code, user)
    invite_id = db.query(GroupInvite.id).filter(GroupInvite.code_hash == _hash(body.code)).scalar()
    state = _join(db, user, group)
    roster.mark_joined(db, group, user, invite_id)
    return _invite_answer(group, teacher, state)


def _join(db: Session, user: User, group: StudentGroup) -> str:
    """Вступить или объяснить 409, почему нельзя."""
    state = _membership_state(db, user, group)
    if state == "not_student":
        raise HTTPException(status_code=409, detail={"code": state, "message": "Вступить в группу может только ученик"})
    if state == "in_other_group":
        # Молча не переводим: прежний преподаватель потерял бы ученика без его ведома.
        raise HTTPException(status_code=409, detail={"code": state, "message": "Вы уже состоите в другой группе"})
    if state == "can_join":
        db.add(StudentGroupMember(group_id=group.id, user_id=user.id))
        try:
            db.commit()
        except IntegrityError:  # параллельное вступление: user_id уникален
            db.rollback()
            state = _membership_state(db, user, group)
            if state != "already_member":
                raise HTTPException(status_code=409, detail={"code": state, "message": "Вы уже состоите в другой группе"})
    return "already_member"


# ===========================================================================
# Сотрудник: роли и вузы
# ===========================================================================

class RoleBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["student", "teacher", "university"]
    organization_name: Optional[str] = Field(default=None, max_length=200)


@admin_router.put("/accounts/{user_id}/role")
def set_role(user_id: int, body: RoleBody, db: Session = Depends(get_db), admin: Admin = Depends(CAN_ASSIGN_ROLES)):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Пользователь не найден")
    organization = db.query(Organization).filter(Organization.representative_user_id == user.id).first()
    if body.role == "university" and organization is None:
        name = (body.organization_name or "").strip()
        if not name:
            raise HTTPException(status_code=422, detail="Укажите название вуза")
        organization = Organization(name=name, representative_user_id=user.id)
        db.add(organization)
    row = db.get(UserRole, user.id)
    if body.role == "student":
        if row is not None:
            db.delete(row)
    else:
        if row is None:
            row = UserRole(user_id=user.id, role=body.role)
            db.add(row)
        row.role = body.role
        row.assigned_by_admin_id = admin.id
        row.assigned_at = datetime.utcnow()
    db.commit()
    return {"user_id": user.id, "role": body.role,
            "organization": {"id": organization.id, "name": organization.name}
            if organization is not None and body.role == "university" else None}


def _like(value: str) -> str:
    return "%" + value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


@admin_router.get("/accounts")
def find_accounts(q: str = "", role: Optional[Literal["teacher", "university"]] = None,
                  db: Session = Depends(get_db), _: Admin = Depends(CAN_ASSIGN_ROLES)):
    """Поиск по имени и почте; без запроса — только те, у кого есть роль. С role — все с этой ролью."""
    query = db.query(User, UserRole.role).outerjoin(UserRole, UserRole.user_id == User.id)
    term = q.strip()[:100]
    if role:
        query = query.filter(UserRole.role == role)
    if term:
        pattern = _like(term)
        query = query.filter(or_(User.username.ilike(pattern, escape="\\"), User.email.ilike(pattern, escape="\\")))
    else:
        query = query.filter(UserRole.user_id.isnot(None))
    query = query.order_by(User.username)
    if role is None:
        query = query.limit(50)
    return [{"id": u.id, "username": u.username, "email": u.email, "role": found or "student"}
            for u, found in query]


@admin_router.get("/organizations")
def list_organizations(db: Session = Depends(get_db), _: Admin = Depends(CAN_ASSIGN_ROLES)):
    out = []
    for organization in db.query(Organization).order_by(Organization.name, Organization.id):
        representative = db.get(User, organization.representative_user_id)
        teachers = (db.query(User).join(OrganizationTeacher, OrganizationTeacher.teacher_user_id == User.id)
                    .filter(OrganizationTeacher.organization_id == organization.id).order_by(User.username))
        out.append({"id": organization.id, "name": organization.name,
                    "representative": {"id": representative.id, "username": representative.username,
                                       "active": role_of(db, representative.id) == "university"},
                    "teachers": [{"id": t.id, "username": t.username} for t in teachers]})
    return out


class OrganizationTeachers(BaseModel):
    model_config = ConfigDict(extra="forbid")
    add: List[int] = Field(default_factory=list, max_length=500)
    remove: List[int] = Field(default_factory=list, max_length=500)


@admin_router.put("/organizations/{organization_id}/teachers")
def set_organization_teachers(organization_id: int, body: OrganizationTeachers, db: Session = Depends(get_db),
                              _: Admin = Depends(CAN_ASSIGN_ROLES)):
    organization = db.get(Organization, organization_id)
    if organization is None:
        raise HTTPException(status_code=404, detail="Организация не найдена")
    subscription.lock(db, organization.id)
    limit = subscription.current(db, organization.id)
    for user_id in body.add:
        if db.get(User, user_id) is None or role_of(db, user_id) != "teacher":
            raise HTTPException(status_code=409, detail={"code": "not_teacher", "user_id": user_id})
        row = db.get(OrganizationTeacher, user_id)
        if row is None:
            db.add(OrganizationTeacher(teacher_user_id=user_id, organization_id=organization.id))
        elif row.organization_id != organization.id:
            raise HTTPException(status_code=409, detail={"code": "in_other_organization", "user_id": user_id})
    if body.remove:
        db.query(OrganizationTeacher).filter(
            OrganizationTeacher.organization_id == organization.id,
            OrganizationTeacher.teacher_user_id.in_(body.remove)).delete(synchronize_session=False)
    db.flush()
    if body.add and limit is not None and subscription.seats_used(db, organization.id) > limit.seats:
        db.rollback()
        raise HTTPException(status_code=409, detail={"code": "no_seats", "seats": limit.seats})
    db.commit()
    ids = [r.teacher_user_id for r in db.query(OrganizationTeacher)
           .filter(OrganizationTeacher.organization_id == organization.id)]
    return {"id": organization.id, "name": organization.name, "teacher_ids": sorted(ids)}
