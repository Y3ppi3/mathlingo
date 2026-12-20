"""
Состояние лимитов ИИ для панели «Расходы и лимиты» (docs/AI_LIMITS.md).

Показывается только то, что шлюз действительно применяет (app/ai/gateway.py,
Gateway._limits): счётчики ai_usage_counters по периодам UTC — сутки
(`day:YYYY-MM-DD`, сброс в 00:00 UTC) и месяц (`month:YYYY-MM`, сброс 1-го
числа в 00:00 UTC). Лимитов, которых нет в коде (неделя, токены, модель,
лимиты провайдера), здесь нет — для них возвращается явное состояние
«не поддерживается» / «не задан» / «недоступно извне», а не выдуманные числа.

Значения лимита: None — без лимита; 0 — запрещено (резерв `used + 1 <= 0`
невозможен).
"""
from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any, Dict, List, Optional

from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.ai import settings as ai_settings
from app.models import AIRequestLog, AIUsageCounter

NEAR = 0.7  # «приближается к лимиту» — та же граница, что у предупреждения в интерфейсе


def _resets(now: datetime) -> Dict[str, datetime]:
    day = datetime(now.year, now.month, now.day) + timedelta(days=1)
    month = datetime(now.year + (now.month == 12), now.month % 12 + 1, 1)
    return {"day": day, "month": month}


def _counter(db: Session, scope: str, period_key: str) -> Optional[AIUsageCounter]:
    return db.query(AIUsageCounter).filter_by(scope=scope, period_key=period_key).first()


def _bar(key: str, period: str, unit: str, limit, counter: Optional[AIUsageCounter], reset_at: datetime,
         currency: Optional[str] = None) -> Dict[str, Any]:
    if unit == "requests":
        used = counter.requests if counter else 0
        reserved = counter.reserved_requests if counter else 0
        lim = None if limit is None else int(limit)
    else:
        used = str(counter.cost) if counter else "0"
        reserved = str(counter.reserved_cost) if counter else "0"
        lim = None if limit is None else str(Decimal(str(limit)))
    return {"key": key, "period": period, "unit": unit, "used": used, "reserved": reserved, "limit": lim,
            "currency": currency, "reset_at": reset_at.isoformat() + "Z"}


def status(db: Session, admin_id: int, now: Optional[datetime] = None) -> Dict[str, Any]:
    now = now or datetime.utcnow()
    cfg = ai_settings.get(db, "limits")
    resets = _resets(now)
    day, month = f"day:{now:%Y-%m-%d}", f"month:{now:%Y-%m}"
    cur = cfg.get("currency")
    g_day, g_month = _counter(db, "global", day), _counter(db, "global", month)

    bars: List[Dict[str, Any]] = [
        _bar("global_daily_requests", "day", "requests", cfg["global_daily_requests"], g_day, resets["day"]),
        _bar("global_monthly_requests", "month", "requests", cfg["global_monthly_requests"], g_month, resets["month"]),
        _bar("global_daily_cost", "day", "cost", cfg["global_daily_cost"], g_day, resets["day"], cur),
        _bar("global_monthly_cost", "month", "cost", cfg["global_monthly_cost"], g_month, resets["month"], cur),
        _bar("per_admin_daily_requests", "day", "requests", cfg["per_admin_daily_requests"],
             _counter(db, f"admin:{admin_id}", day), resets["day"]),
    ]
    for purpose, lim in sorted((cfg.get("per_purpose_daily_requests") or {}).items()):
        b = _bar("per_purpose_daily_requests", "day", "requests", lim, _counter(db, f"purpose:{purpose}", day), resets["day"])
        b["purpose"] = purpose
        bars.append(b)

    # Лимит ученика действует на каждую учётную запись отдельно: одной «шкалы»
    # нет — показываем, сколько учеников упёрлись в лимит или близки к нему.
    per_user = cfg["per_user_daily_requests"]
    users = db.query(AIUsageCounter.requests).filter(AIUsageCounter.scope.like("user:%"),
                                                      AIUsageCounter.period_key == day).all()
    used_list = [u[0] for u in users]
    students = {
        "limit": per_user, "reset_at": resets["day"].isoformat() + "Z", "active": len(used_list),
        "max_used": max(used_list) if used_list else 0,
        "at_limit": sum(1 for u in used_list if per_user is not None and u >= per_user),
        "near_limit": sum(1 for u in used_list if per_user and NEAR * per_user <= u < per_user),
    }

    # Токены: лимита в коде нет — только расход (сообщённый провайдером).
    def tokens(since: datetime) -> Dict[str, Any]:
        q = db.query(func.sum(AIRequestLog.input_tokens), func.sum(AIRequestLog.output_tokens),
                     func.sum(case(((AIRequestLog.status == "ok") & AIRequestLog.input_tokens.is_(None), 1), else_=0)),
                     func.sum(case(((AIRequestLog.status == "ok") & AIRequestLog.cost_known.is_(False), 1), else_=0)),
                     ).filter(AIRequestLog.created_at >= since, AIRequestLog.is_test.is_(False)).one()
        return {"input": int(q[0]) if q[0] is not None else None, "output": int(q[1]) if q[1] is not None else None,
                "ok_without_usage": int(q[2] or 0), "ok_missing_pricing": int(q[3] or 0)}

    day_start = datetime(now.year, now.month, now.day)
    month_start = datetime(now.year, now.month, 1)
    return {
        "timezone": "UTC", "now": now.isoformat() + "Z", "resets": {k: v.isoformat() + "Z" for k, v in resets.items()},
        "currency": cur, "bars": bars, "students": students,
        "tokens": {"day": tokens(day_start), "month": tokens(month_start), "limit": None},
        # max_concurrency — на процесс API; в работе по всем процессам — резервы
        # глобального суточного счётчика (запросы, ушедшие провайдеру и ещё без итога).
        "concurrency": {"per_process_limit": cfg["max_concurrency"],
                        "in_flight_all_processes": g_day.reserved_requests if g_day else 0},
        "unsupported": ["weekly_requests", "token_budget", "per_model_limits"],
        "external": {"provider_limits": "unavailable"},
    }


def warnings_for(db: Session, proposed: Dict[str, Any], admin_id: int) -> List[Dict[str, Any]]:
    """
    Новые лимиты ниже уже израсходованного в текущем периоде — предупреждение, не
    запрет. Проверяются только изменённые значения: форма присылает все поля, и
    неизменённый лимит, уже исчерпанный, не должен «предупреждать» при каждом
    сохранении.
    """
    saved = ai_settings.get(db, "limits")
    changed = lambda k: k in proposed and proposed[k] is not None and proposed[k] != saved.get(k)  # noqa: E731
    current = status(db, admin_id)
    out: List[Dict[str, Any]] = []

    def check(key: str, new, used, purpose=None, reset_at=None):
        if Decimal(str(new)) < Decimal(str(used)):
            out.append({"key": key, "purpose": purpose, "used": used, "new_limit": new, "reset_at": reset_at})

    for b in current["bars"]:
        if b["key"] in ("per_purpose_daily_requests",) or not changed(b["key"]):
            continue
        check(b["key"], proposed[b["key"]], b["used"], reset_at=b["reset_at"])

    now = datetime.utcnow()
    day = f"day:{now:%Y-%m-%d}"
    old_pp = saved.get("per_purpose_daily_requests") or {}
    for purpose, new in (proposed.get("per_purpose_daily_requests") or {}).items():
        if new is None or new == old_pp.get(purpose):
            continue
        c = _counter(db, f"purpose:{purpose}", day)
        check("per_purpose_daily_requests", new, c.requests if c else 0, purpose, _resets(now)["day"].isoformat() + "Z")

    if changed("per_user_daily_requests"):
        new_user = int(proposed["per_user_daily_requests"])
        reached = db.query(func.count(AIUsageCounter.id)).filter(
            AIUsageCounter.scope.like("user:%"), AIUsageCounter.period_key == day,
            AIUsageCounter.requests >= new_user).scalar() or 0
        if reached:
            out.append({"key": "per_user_daily_requests", "used": current["students"]["max_used"],
                        "new_limit": new_user, "students_over": int(reached),
                        "reset_at": current["students"]["reset_at"]})
    return out
