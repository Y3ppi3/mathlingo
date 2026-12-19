"""
Уведомления учеников. Текст — ключ перевода по kind + params, поэтому
уведомление показывается на языке интерфейса. Необязательные виды ученик
может отключить (кроме ответов на обращения и системных). dedupe_key не
даёт создать одно и то же уведомление дважды.
"""
from __future__ import annotations

import logging
from typing import Iterable, Optional

from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)


def _disabled(db: Session, user_id: int) -> set:
    from app.models import NotificationPreference
    p = db.get(NotificationPreference, user_id)
    return set(p.disabled_kinds or []) if p else set()


def notify(db: Session, user_id: int, kind: str, params: Optional[dict] = None, *, link: Optional[str] = None,
           dedupe_key: Optional[str] = None) -> bool:
    """Создаёт уведомление; ошибки не роняют основное действие."""
    from app.models import Notification
    try:
        if kind not in Notification.KINDS:
            raise ValueError(kind)
        if kind not in Notification.MANDATORY and kind in _disabled(db, user_id):
            return False
        if dedupe_key and db.query(Notification.id).filter_by(user_id=user_id, dedupe_key=dedupe_key).first():
            return False
        db.add(Notification(user_id=user_id, kind=kind, params=params or {}, link=link, dedupe_key=dedupe_key))
        db.commit()
        return True
    except Exception:
        logger.exception("notification_failed kind=%s", kind)
        db.rollback()
        return False


def notify_many(db: Session, user_ids: Iterable[int], kind: str, params: Optional[dict] = None, *,
                link: Optional[str] = None, dedupe_prefix: Optional[str] = None) -> int:
    n = 0
    for uid in set(user_ids):
        if notify(db, uid, kind, params, link=link, dedupe_key=f"{dedupe_prefix}:{uid}" if dedupe_prefix else None):
            n += 1
    return n
