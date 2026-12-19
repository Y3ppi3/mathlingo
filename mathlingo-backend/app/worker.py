"""
Фоновый воркер Content Studio (docs/AI_CONTENT_STUDIO.md).

    python -m app.worker            # цикл
    python -m app.worker --once     # обработать одно задание и выйти

Очередь — таблица ai_generation_items (без второй системы очередей).
Захват задания — условный UPDATE (pending или истёкшая аренда → processing),
поэтому несколько воркеров не обработают одно задание дважды; упавший
воркер оставляет аренду, по истечении которой задание подхватит другой.
После MAX_ATTEMPTS попыток задание помечается failed_generation.
Публикации нет: воркер доводит задание максимум до черновика Task(draft).
"""
from __future__ import annotations

import argparse
import logging
import signal
import time
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy import or_, update
from sqlalchemy.orm import Session

from app.models import AIGenerationItem, AIGenerationOrder

logger = logging.getLogger("mathlingo.worker")
LEASE_S = 180
HEARTBEAT_KEY = "worker:content:heartbeat"
_stop = False


def _heartbeat() -> None:
    try:
        from app.services import cache
        cache.get_client().set(HEARTBEAT_KEY, str(time.time()), ex=600)
    except Exception:
        pass


def claim_next(db: Session, now: Optional[datetime] = None) -> Optional[AIGenerationItem]:
    now = now or datetime.utcnow()
    candidates = (db.query(AIGenerationItem.id)
                  .join(AIGenerationOrder, AIGenerationOrder.id == AIGenerationItem.order_id)
                  .filter(AIGenerationOrder.provider == "gateway")
                  .filter(or_(AIGenerationItem.status == "pending",
                              (AIGenerationItem.status == "processing") & (AIGenerationItem.locked_until < now)))
                  .order_by(AIGenerationItem.id).limit(10).all())
    for (item_id,) in candidates:
        res = db.execute(
            update(AIGenerationItem)
            .where(AIGenerationItem.id == item_id)
            .where(or_(AIGenerationItem.status == "pending",
                       (AIGenerationItem.status == "processing") & (AIGenerationItem.locked_until < now)))
            .values(status="processing", locked_until=now + timedelta(seconds=LEASE_S),
                    attempts=AIGenerationItem.attempts + 1)
            .execution_options(synchronize_session=False))
        db.commit()
        if res.rowcount == 1:
            return db.get(AIGenerationItem, item_id)
    return None


def _finish_order(db: Session, order: AIGenerationOrder) -> None:
    open_items = db.query(AIGenerationItem).filter(AIGenerationItem.order_id == order.id,
                                                   AIGenerationItem.status.in_(("pending", "processing"))).count()
    if open_items == 0 and order.status != "completed":
        order.status = "completed"
        order.finished_at = datetime.utcnow()
        db.commit()


def process_once(db: Session, gateway=None) -> bool:
    """Обработать одно задание. False — очередь пуста."""
    from app.ai.gateway import Gateway
    from app.services import ai_pipeline
    from app.services.ai_provider import GatewayAIProvider

    _heartbeat()
    item = claim_next(db)
    if item is None:
        return False
    order = item.order
    if order.status == "queued":
        order.status = "processing"
        db.commit()
    if item.attempts > AIGenerationItem.MAX_ATTEMPTS:
        item.status, item.failure_reason, item.locked_until = "failed_generation", "Превышено число попыток", None
        db.commit()
    else:
        provider = GatewayAIProvider(db, gateway or Gateway(), order, order.requested_by_admin_id)
        try:
            ai_pipeline.process_item(db, order, item, provider)
        except Exception as e:  # стадия упала неожиданно — не держим аренду до истечения
            db.rollback()
            logger.exception("content_worker item=%s failed", item.id)
            item = db.get(AIGenerationItem, item.id)
            item.status = "pending" if item.attempts < AIGenerationItem.MAX_ATTEMPTS else "failed_generation"
            item.failure_reason = type(e).__name__
        item.locked_until = None
        db.commit()
    _finish_order(db, order)
    return True


def main() -> None:
    from app.database import SessionLocal
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--idle", type=float, default=3.0)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

    def stop(*_):
        global _stop
        _stop = True
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    logger.info("content_worker started")
    while not _stop:
        with SessionLocal() as db:
            worked = process_once(db)
        if args.once:
            break
        if not worked:
            _heartbeat()
            time.sleep(args.idle)
    logger.info("content_worker stopped")


if __name__ == "__main__":
    main()
