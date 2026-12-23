"""
Флаги функций, обратная связь, уведомления (docs/FEATURE_FLAGS.md,
docs/ADMIN_PANEL.md).

Обратная связь: в context принимаются только перечисленные безопасные поля;
всё прочее (куки, токены, тексты ответов, email) отбрасывается сервером.
"""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth import assert_recent_auth, get_admin_current_user, get_current_user, require_role
from app.database import get_db
from app.models import (Admin, Feedback, FeedbackEvent, FeatureFlag, FeatureFlagChange, Notification,
                        NotificationPreference, StudentGroup, User)
from app.services import feature_flags, notifications, rate_limit

student_router = APIRouter(prefix="/api", tags=["platform"])
admin_router = APIRouter(prefix="/admin", tags=["admin_platform"])

CAN_MANAGE_FLAGS = require_role("superadmin")
# Без teacher: в ленте отзывы всех учеников (в т.ч. чужих групп) с user_id —
# преподавателю они не нужны и раскрывали бы данные чужих учеников.
CAN_HANDLE_FEEDBACK = require_role("superadmin", "content_manager")


# ===================================================================== flags
class FlagPatch(BaseModel):
    enabled: bool
    rules: Dict[str, List[Any]] = Field(default_factory=dict)
    reason: Optional[str] = Field(None, max_length=300)
    confirm: bool = False


def _clean_rules(db: Session, rules: Dict[str, List[Any]]) -> Dict[str, List[Any]]:
    allowed = {"roles", "groups", "users"}
    if set(rules) - allowed:
        raise HTTPException(422, "rules: допустимы roles, groups, users")
    roles = [r for r in rules.get("roles", []) if r in ("superadmin", "content_manager", "teacher")]
    if len(roles) != len(rules.get("roles", [])):
        raise HTTPException(422, "Неизвестная роль")
    groups = [int(g) for g in rules.get("groups", [])]
    users = [int(u) for u in rules.get("users", [])]
    if len(groups) > 200 or len(users) > 1000:
        raise HTTPException(422, "Слишком длинный список")
    if groups and db.query(StudentGroup).filter(StudentGroup.id.in_(groups)).count() != len(set(groups)):
        raise HTTPException(422, "Группа не найдена")
    if users and db.query(User).filter(User.id.in_(users)).count() != len(set(users)):
        raise HTTPException(422, "Ученик не найден")
    out = {}
    if roles:
        out["roles"] = sorted(set(roles))
    if groups:
        out["groups"] = sorted(set(groups))
    if users:
        out["users"] = sorted(set(users))
    return out


@admin_router.get("/feature-flags")
def list_flags(db: Session = Depends(get_db), current_admin: Admin = Depends(get_admin_current_user)):
    return list(feature_flags.snapshot(db).values())


@admin_router.put("/feature-flags/{key}")
def put_flag(key: str, body: FlagPatch, request: Request, db: Session = Depends(get_db),
             current_admin: Admin = Depends(CAN_MANAGE_FLAGS)):
    d = feature_flags.REGISTRY.get(key)
    if d is None:
        raise HTTPException(404, "Неизвестный флаг")
    if d.critical:
        assert_recent_auth(request)  # регистрация / режим обслуживания
    if d.critical and not (body.confirm and (body.reason or "").strip()):
        raise HTTPException(409, "Критичный флаг: нужно подтверждение (confirm) и причина (reason)")
    rules = _clean_rules(db, body.rules)
    row = db.get(FeatureFlag, key)
    old = {"enabled": row.enabled, "rules": row.rules} if row else {"enabled": d.default, "rules": {}, "default": True}
    if row is None:
        row = FeatureFlag(key=key)
        db.add(row)
    row.enabled, row.rules = body.enabled, rules
    row.updated_by_admin_id, row.updated_at = current_admin.id, datetime.utcnow()
    db.add(FeatureFlagChange(key=key, old_value=old, new_value={"enabled": body.enabled, "rules": rules},
                             reason=(body.reason or "").strip() or None, admin_id=current_admin.id))
    db.commit()
    feature_flags.invalidate()
    return feature_flags.snapshot(db)[key]


@admin_router.get("/feature-flags/changes")
def flag_changes(limit: int = Query(100, ge=1, le=500), db: Session = Depends(get_db),
                 current_admin: Admin = Depends(get_admin_current_user)):
    rows = db.query(FeatureFlagChange).order_by(FeatureFlagChange.id.desc()).limit(limit).all()
    return [{"id": r.id, "key": r.key, "old": r.old_value, "new": r.new_value, "reason": r.reason,
             "admin_id": r.admin_id, "created_at": r.created_at} for r in rows]


@student_router.get("/features")
def my_features(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Флаги для интерфейса текущего ученика. Только для отображения — доступ проверяет сервер."""
    return {k: feature_flags.is_enabled(db, k, user=current_user)
            for k, d in feature_flags.REGISTRY.items() if d.audience in ("students", "all")}


@student_router.get("/public/status")
def public_status(db: Session = Depends(get_db)):
    """Без авторизации: режим обслуживания и открыта ли регистрация. Никаких деталей системы."""
    return {"maintenance": feature_flags.is_enabled(db, "maintenance_mode"),
            "registration": feature_flags.is_enabled(db, "registration"),
            "teacher_registration": feature_flags.is_enabled(db, "teacher_accounts")}


# ================================================================== feedback
SAFE_CONTEXT = {
    "page": re.compile(r"^/[A-Za-z0-9/_\-.?=&%]{0,200}$"),
    "app_version": re.compile(r"^[A-Za-z0-9.\-+]{1,40}$"),
    "locale": re.compile(r"^(ru|en|de|zh-Hans)$"),
    "device": re.compile(r"^(desktop|tablet|mobile|android)$"),
    "theme": re.compile(r"^(light|dark)$"),
}
REF_TYPES = {"exam_task", "task", "game", "scenario", "page", "hint"}
_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_TOKENISH = re.compile(r"\b(?:eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]{8,})")


def _safe_context(raw: Dict[str, Any]) -> Dict[str, str]:
    out = {}
    for k, pattern in SAFE_CONTEXT.items():
        v = raw.get(k)
        if isinstance(v, str) and pattern.fullmatch(v):
            # Query-параметры страницы могут нести токены (сброс пароля) — отрезаем.
            out[k] = v.split("?", 1)[0] if k == "page" else v
    return out


def _scrub(text: str) -> str:
    return _TOKENISH.sub("[скрыто]", _EMAIL.sub("[email скрыт]", text))


class FeedbackIn(BaseModel):
    category: str
    message: str = Field(..., min_length=3, max_length=2000)
    ref_type: Optional[str] = None
    ref_id: Optional[str] = Field(None, max_length=64, pattern=r"^[A-Za-z0-9_\-:.]{1,64}$")
    context: Dict[str, Any] = Field(default_factory=dict)
    website: Optional[str] = None  # ловушка для ботов: люди это поле не видят


def _feedback_out(f: Feedback, with_events: bool = False, db: Optional[Session] = None, staff: bool = False) -> dict:
    out = {"id": f.id, "category": f.category, "message": f.message, "context": f.context or {},
           "ref_type": f.ref_type, "ref_id": f.ref_id, "status": f.status, "created_at": f.created_at,
           "updated_at": f.updated_at}
    if staff:
        out.update(priority=f.priority, assignee_admin_id=f.assignee_admin_id, user_id=f.user_id,
                   reporter_admin_id=f.reporter_admin_id)
    if with_events and db is not None:
        q = db.query(FeedbackEvent).filter_by(feedback_id=f.id).order_by(FeedbackEvent.id)
        events = q.all() if staff else [e for e in q.all() if e.kind in ("reply", "status")]
        out["events"] = [{"kind": e.kind, "payload": e.payload, "admin_id": e.admin_id if staff else None,
                          "created_at": e.created_at} for e in events]
    return out


@student_router.post("/feedback", status_code=201)
def send_feedback(body: FeedbackIn, request: Request, db: Session = Depends(get_db),
                  current_user: User = Depends(get_current_user)):
    rate_limit.check(request, [(rate_limit.FEEDBACK_PER_ACCOUNT, str(current_user.id)),
                               (rate_limit.FEEDBACK_PER_IP, rate_limit.client_ip(request))])
    if body.website:  # бот заполнил скрытое поле — отвечаем как обычно, но не сохраняем
        return {"id": None, "status": "new"}
    if body.category not in Feedback.CATEGORIES:
        raise HTTPException(422, "Неизвестная категория")
    if body.ref_type and body.ref_type not in REF_TYPES:
        raise HTTPException(422, "Неизвестный тип объекта")
    message = _scrub(body.message.strip())
    # Повтор того же текста в течение часа — не дублируем.
    dup = db.query(Feedback).filter_by(user_id=current_user.id, message=message).order_by(Feedback.id.desc()).first()
    if dup and (datetime.utcnow() - dup.created_at).total_seconds() < 3600:
        return {"id": dup.id, "status": dup.status, "duplicate": True}
    f = Feedback(user_id=current_user.id, category=body.category, message=message,
                 context=_safe_context(body.context), ref_type=body.ref_type, ref_id=body.ref_id,
                 priority="high" if body.category == "math_error" else "normal")
    db.add(f)
    db.commit()
    return {"id": f.id, "status": f.status}


@student_router.get("/feedback/mine")
def my_feedback(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    rows = db.query(Feedback).filter_by(user_id=current_user.id).order_by(Feedback.id.desc()).limit(50).all()
    return [_feedback_out(f, True, db) for f in rows]


class FeedbackPatch(BaseModel):
    status: Optional[str] = None
    priority: Optional[str] = None
    assignee_admin_id: Optional[int] = None
    unassign: bool = False


class FeedbackNote(BaseModel):
    text: str = Field(..., min_length=1, max_length=2000)
    reply: bool = False  # True — ответ автору (видит ученик), False — внутренняя заметка


@admin_router.get("/feedback")
def inbox(status: Optional[str] = None, category: Optional[str] = None, priority: Optional[str] = None,
          assignee: Optional[str] = None, ref_type: Optional[str] = None, q: Optional[str] = Query(None, max_length=100),
          page: int = Query(1, ge=1), page_size: int = Query(30, ge=1, le=100),
          db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_HANDLE_FEEDBACK)):
    query = db.query(Feedback)
    if status:
        query = query.filter(Feedback.status == status)
    if category:
        query = query.filter(Feedback.category == category)
    if priority:
        query = query.filter(Feedback.priority == priority)
    if ref_type:
        query = query.filter(Feedback.ref_type == ref_type)
    if assignee == "me":
        query = query.filter(Feedback.assignee_admin_id == current_admin.id)
    elif assignee == "none":
        query = query.filter(Feedback.assignee_admin_id.is_(None))
    if q:
        query = query.filter(Feedback.message.ilike(f"%{q.replace('%', '').replace('_', '')}%"))
    total = query.count()
    order = {"critical": 0, "high": 1, "normal": 2, "low": 3}
    rows = query.order_by(Feedback.id.desc()).offset((page - 1) * page_size).limit(page_size).all()
    counts = dict(db.query(Feedback.status, func.count(Feedback.id)).group_by(Feedback.status).all())
    return {"total": total, "page": page, "page_size": page_size, "counts": counts,
            "items": sorted([_feedback_out(f, staff=True) for f in rows],
                            key=lambda x: (x["status"] != "new", order.get(x["priority"], 9)))}


def _get_feedback(db: Session, fid: int) -> Feedback:
    f = db.get(Feedback, fid)
    if f is None:
        raise HTTPException(404, "Обращение не найдено")
    return f


@admin_router.get("/feedback/{fid}")
def feedback_detail(fid: int, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_HANDLE_FEEDBACK)):
    return _feedback_out(_get_feedback(db, fid), True, db, staff=True)


@admin_router.patch("/feedback/{fid}")
def update_feedback(fid: int, body: FeedbackPatch, db: Session = Depends(get_db),
                    current_admin: Admin = Depends(CAN_HANDLE_FEEDBACK)):
    f = _get_feedback(db, fid)
    events = []
    if body.status is not None and body.status != f.status:
        if body.status not in Feedback.STATUSES:
            raise HTTPException(422, "Недопустимый статус")
        events.append(FeedbackEvent(feedback_id=f.id, admin_id=current_admin.id, kind="status",
                                    payload={"from": f.status, "to": body.status}))
        f.status = body.status
    if body.priority is not None and body.priority != f.priority:
        if body.priority not in Feedback.PRIORITIES:
            raise HTTPException(422, "Недопустимый приоритет")
        events.append(FeedbackEvent(feedback_id=f.id, admin_id=current_admin.id, kind="priority",
                                    payload={"from": f.priority, "to": body.priority}))
        f.priority = body.priority
    if body.unassign or body.assignee_admin_id is not None:
        new = None if body.unassign else body.assignee_admin_id
        if new is not None and db.get(Admin, new) is None:
            raise HTTPException(422, "Сотрудник не найден")
        events.append(FeedbackEvent(feedback_id=f.id, admin_id=current_admin.id, kind="assign",
                                    payload={"from": f.assignee_admin_id, "to": new}))
        f.assignee_admin_id = new
    for e in events:
        db.add(e)
    f.updated_at = datetime.utcnow()
    db.commit()
    if any(e.kind == "status" for e in events) and f.user_id and f.status in ("resolved", "rejected"):
        notifications.notify(db, f.user_id, "feedback_reply", {"feedback_id": f.id, "status": f.status},
                             dedupe_key=f"feedback:{f.id}:{f.status}")
    return _feedback_out(f, True, db, staff=True)


@admin_router.post("/feedback/{fid}/notes")
def add_note(fid: int, body: FeedbackNote, db: Session = Depends(get_db),
             current_admin: Admin = Depends(CAN_HANDLE_FEEDBACK)):
    f = _get_feedback(db, fid)
    db.add(FeedbackEvent(feedback_id=f.id, admin_id=current_admin.id, kind="reply" if body.reply else "note",
                         payload={"text": body.text.strip()}))
    f.updated_at = datetime.utcnow()
    if body.reply and f.status == "new":
        f.status = "in_progress"
    db.commit()
    if body.reply and f.user_id:
        # Текст ответа адресован самому ученику — кладём его в уведомление
        # (страницы «Мои сообщения» в клиенте нет; ссылка не нужна).
        notifications.notify(db, f.user_id, "feedback_reply", {"feedback_id": f.id, "text": body.text.strip()[:500]})
    return _feedback_out(f, True, db, staff=True)


# ============================================================= notifications
class PrefsIn(BaseModel):
    disabled_kinds: List[str] = Field(default_factory=list)


@student_router.get("/notifications")
def list_notifications(unread_only: bool = False, limit: int = Query(30, ge=1, le=100),
                       db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    q = db.query(Notification).filter_by(user_id=current_user.id)
    if unread_only:
        q = q.filter(Notification.read_at.is_(None))
    rows = q.order_by(Notification.id.desc()).limit(limit).all()
    unread = db.query(func.count(Notification.id)).filter(Notification.user_id == current_user.id,
                                                          Notification.read_at.is_(None)).scalar()
    return {"unread": unread or 0,
            "items": [{"id": n.id, "kind": n.kind, "params": n.params or {}, "link": n.link,
                       "read": n.read_at is not None, "created_at": n.created_at} for n in rows]}


@student_router.post("/notifications/{nid}/read")
def read_notification(nid: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    n = db.query(Notification).filter_by(id=nid, user_id=current_user.id).first()
    if n is None:
        raise HTTPException(404, "Уведомление не найдено")
    n.read_at = n.read_at or datetime.utcnow()
    db.commit()
    return {"ok": True}


@student_router.post("/notifications/read-all")
def read_all(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    db.query(Notification).filter(Notification.user_id == current_user.id, Notification.read_at.is_(None)) \
        .update({Notification.read_at: datetime.utcnow()}, synchronize_session=False)
    db.commit()
    return {"ok": True}


@student_router.get("/notifications/preferences")
def get_prefs(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    p = db.get(NotificationPreference, current_user.id)
    return {"disabled_kinds": (p.disabled_kinds if p else []), "kinds": list(Notification.KINDS),
            "mandatory": list(Notification.MANDATORY)}


@student_router.put("/notifications/preferences")
def put_prefs(body: PrefsIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    kinds = [k for k in body.disabled_kinds if k in Notification.KINDS and k not in Notification.MANDATORY]
    p = db.get(NotificationPreference, current_user.id)
    if p is None:
        p = NotificationPreference(user_id=current_user.id)
        db.add(p)
    p.disabled_kinds, p.updated_at = sorted(set(kinds)), datetime.utcnow()
    db.commit()
    return {"disabled_kinds": p.disabled_kinds}
