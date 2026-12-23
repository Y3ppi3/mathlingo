"""
Бюджеты и лимиты AI. Резерв → итог, атомарно на уровне БД:

    UPDATE ai_usage_counters
       SET reserved_requests = reserved_requests + 1, reserved_cost = reserved_cost + :c
     WHERE id = :id
       AND requests + reserved_requests + 1 <= :limit_requests
       AND cost + reserved_cost + :c <= :limit_cost

rowcount = 0 → лимит исчерпан. Параллельные запросы не могут вместе
превысить лимит: условие проверяется и применяется одной операцией
(в PostgreSQL — под блокировкой строки). Счётчики живут в отдельной сессии,
чтобы резерв был виден другим запросам сразу, независимо от транзакции
вызывающего кода.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import List, Optional, Tuple

from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import AIUsageCounter


@dataclass
class Limit:
    scope: str
    period_key: str
    max_requests: Optional[int] = None
    max_cost: Optional[Decimal] = None


@dataclass
class Reservation:
    est_cost: Decimal
    counter_ids: List[int] = field(default_factory=list)
    settled: bool = False


class BudgetExceeded(Exception):
    def __init__(self, scope: str, what: str):
        super().__init__(f"Исчерпан лимит {what} ({scope})")
        self.scope = scope
        self.what = what


def period_keys(now: Optional[datetime] = None) -> Tuple[str, str]:
    now = now or datetime.utcnow()
    return f"day:{now:%Y-%m-%d}", f"month:{now:%Y-%m}"


def _counter_id(db: Session, scope: str, period_key: str) -> int:
    row = db.query(AIUsageCounter.id).filter_by(scope=scope, period_key=period_key).first()
    if row:
        return row[0]
    try:
        c = AIUsageCounter(scope=scope, period_key=period_key, requests=0, reserved_requests=0,
                           cost=Decimal(0), reserved_cost=Decimal(0))
        db.add(c)
        db.commit()
        return c.id
    except IntegrityError:  # строку параллельно создал другой запрос
        db.rollback()
        return db.query(AIUsageCounter.id).filter_by(scope=scope, period_key=period_key).one()[0]


def reserve(db: Session, limits: List[Limit], est_cost: Decimal) -> Reservation:
    """Резервирует один запрос и est_cost во всех областях или не резервирует нигде."""
    res = Reservation(est_cost=est_cost)
    for lim in limits:
        cid = _counter_id(db, lim.scope, lim.period_key)
        stmt = update(AIUsageCounter).where(AIUsageCounter.id == cid)
        if lim.max_requests is not None:
            stmt = stmt.where(AIUsageCounter.requests + AIUsageCounter.reserved_requests + 1 <= lim.max_requests)
        if lim.max_cost is not None:
            stmt = stmt.where(AIUsageCounter.cost + AIUsageCounter.reserved_cost + est_cost <= lim.max_cost)
        stmt = stmt.values(reserved_requests=AIUsageCounter.reserved_requests + 1,
                           reserved_cost=AIUsageCounter.reserved_cost + est_cost,
                           updated_at=datetime.utcnow())
        if db.execute(stmt).rowcount != 1:
            db.rollback()
            release(db, res)
            what = "запросов" if lim.max_cost is None else "бюджета"
            raise BudgetExceeded(lim.scope, what)
        db.commit()
        res.counter_ids.append(cid)
    return res


def settle(db: Session, res: Reservation, actual_cost: Optional[Decimal]) -> None:
    """
    Закрывает резерв. Запрос учитывается всегда (даже неудачный — он мог
    стоить денег). Если фактическая стоимость неизвестна, списывается
    оценка резерва (консервативно).
    """
    if res.settled or not res.counter_ids:
        res.settled = True
        return
    charge = res.est_cost if actual_cost is None else actual_cost
    db.execute(update(AIUsageCounter).where(AIUsageCounter.id.in_(res.counter_ids)).values(
        reserved_requests=AIUsageCounter.reserved_requests - 1, requests=AIUsageCounter.requests + 1,
        reserved_cost=AIUsageCounter.reserved_cost - res.est_cost, cost=AIUsageCounter.cost + charge,
        updated_at=datetime.utcnow()))
    db.commit()
    res.settled = True


def release(db: Session, res: Reservation) -> None:
    """Снимает резерв без списания (запрос к провайдеру не отправлялся)."""
    if res.settled or not res.counter_ids:
        res.settled = True
        return
    db.execute(update(AIUsageCounter).where(AIUsageCounter.id.in_(res.counter_ids)).values(
        reserved_requests=AIUsageCounter.reserved_requests - 1,
        reserved_cost=AIUsageCounter.reserved_cost - res.est_cost, updated_at=datetime.utcnow()))
    db.commit()
    res.settled = True
