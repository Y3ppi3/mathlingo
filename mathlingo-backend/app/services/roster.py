"""
Список группы преподавателя (ВКР-13, docs/ROLES.md): разбор файла, статусы и
связь строки с присоединившимся учеником.
"""
import re
from datetime import datetime
from typing import Optional

from email_validator import EmailNotValidError, validate_email
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import GroupRoster, StudentGroup, StudentGroupMember, User

MAX_ROWS = 300
MAX_CHARS = 60_000
_ADDRESS = re.compile(r"[^\s<>;,\"'()]+@[^\s<>;,\"'()]+")
_HEADER = re.compile(r"e-?mail|почт|адрес", re.IGNORECASE)


def parse(content: str) -> tuple[list[tuple[str, Optional[str]]], list[dict]]:
    """
    Строки вида «email», «ФИО; email», «email,ФИО», «ФИО <email>». Возвращает
    (email в нижнем регистре, имя) и ошибки с номерами строк.
    """
    entries: list[tuple[str, Optional[str]]] = []
    errors: list[dict] = []
    seen: set[str] = set()
    first = True
    for number, line in enumerate(content.lstrip("\ufeff").splitlines(), start=1):
        if not line.strip(" \t;,"):
            continue
        header, first = first, False
        found = _ADDRESS.search(line)
        if found is None:
            if not (header and _HEADER.search(line)):
                errors.append({"line": number, "reason": "no_email"})
            continue
        try:
            address = validate_email(found.group(0).rstrip("."), check_deliverability=False).normalized.lower()
        except EmailNotValidError:
            errors.append({"line": number, "reason": "bad_email"})
            continue
        if address in seen:
            errors.append({"line": number, "reason": "duplicate"})
            continue
        seen.add(address)
        rest = line[:found.start()] + " " + line[found.end():]
        name = " ".join(re.sub(r"[;,\t<>\"()]", " ", rest).split())[:120]
        entries.append((address, name or None))
    return entries, errors


def add(db: Session, group: StudentGroup, entries: list[tuple[str, Optional[str]]], email_status: str) -> list[GroupRoster]:
    """Добавить новых; уже внесённые адреса не трогаются (без commit)."""
    # Параллельные загрузки в одну группу идут по очереди.
    db.query(StudentGroup.id).filter(StudentGroup.id == group.id).with_for_update().one()
    known = {e for (e,) in db.query(GroupRoster.email).filter(GroupRoster.group_id == group.id)}
    created = [GroupRoster(group_id=group.id, email=address, name=name, email_status=email_status,
                           status_at=datetime.utcnow())
               for address, name in entries if address not in known]
    db.add_all(created)
    db.flush()
    # Кто уже в группе, тот отмечен сразу и письма не получает.
    members = (db.query(User).join(StudentGroupMember, StudentGroupMember.user_id == User.id)
               .filter(StudentGroupMember.group_id == group.id).all())
    by_email = {u.email.lower(): u for u in members}
    for row in created:
        if row.email in by_email:
            row.user_id, row.joined_at, row.email_status = by_email[row.email].id, datetime.utcnow(), "none"
    return created


def view(db: Session, group: StudentGroup) -> list[dict]:
    """Глазами преподавателя. Есть ли аккаунт у приглашённого, по статусу не видно."""
    members = {u for (u,) in db.query(StudentGroupMember.user_id).filter(StudentGroupMember.group_id == group.id)}
    out = []
    rows = db.query(GroupRoster).filter(GroupRoster.group_id == group.id).order_by(GroupRoster.name, GroupRoster.email)
    for row in rows:
        username = None
        if row.user_id is not None:
            status = "joined" if row.user_id in members else "left"
            username = db.get(User, row.user_id).username
        else:
            status = {"sent": "invited", "sending": "pending", "none": "not_sent"}.get(row.email_status, row.email_status)
        out.append({"id": row.id, "email": row.email, "name": row.name, "status": status, "username": username})
    return out


def personal_invite_ids(db: Session, group_id: int) -> set[int]:
    return {i for (i,) in db.query(GroupRoster.invite_id)
            .filter(GroupRoster.group_id == group_id, GroupRoster.invite_id.isnot(None))}


def taken_by_other(db: Session, invite_id: int, user_id: int) -> bool:
    return db.query(GroupRoster.id).filter(
        GroupRoster.invite_id == invite_id, GroupRoster.user_id.isnot(None), GroupRoster.user_id != user_id,
    ).first() is not None


def mark_joined(db: Session, group: StudentGroup, user: User, invite_id: Optional[int] = None) -> None:
    """Отметить строку списка: по персональной ссылке, иначе по почте аккаунта."""
    rows = db.query(GroupRoster).filter(GroupRoster.group_id == group.id)
    if rows.filter(GroupRoster.user_id == user.id).first() is not None:
        return
    row = None
    if invite_id is not None:
        row = rows.filter(GroupRoster.invite_id == invite_id, GroupRoster.user_id.is_(None)).first()
    if row is None:
        row = rows.filter(GroupRoster.email == user.email.lower(), GroupRoster.user_id.is_(None)).first()
    if row is not None:
        row.user_id, row.joined_at = user.id, datetime.utcnow()
        db.commit()


def waiting_for(db: Session, user: User) -> list[GroupRoster]:
    """Приглашения из списков на почту этого аккаунта, на которые он ещё не ответил."""
    return (db.query(GroupRoster)
            .filter(GroupRoster.email == func.lower(user.email), GroupRoster.user_id.is_(None),
                    GroupRoster.declined_at.is_(None))
            .order_by(GroupRoster.id).all())
