"""
Состояние системы (docs/SYSTEM_HEALTH.md).

* /healthz (в main.py) — живость процесса, без зависимостей.
* /readyz — готовность принимать трафик: БД и Redis. Публично отдаётся только
  ready/not_ready без подробностей.
* /admin/system — подробности для superadmin: проверки с задержкой, версия,
  миграции, агрегаты запросов, ошибки по классам, сводка AI (без обращения
  к провайдерам — по журналу и последним проверкам), почта, фоновые задачи.
"""
from __future__ import annotations

import os
import time
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.auth import require_role
from app.database import get_db
from app.models import Admin
from app.services import cache, observability

router = APIRouter(tags=["system"])
CAN_VIEW_SYSTEM = require_role("superadmin")


def _check_db(db: Session) -> dict:
    t0 = time.monotonic()
    try:
        db.execute(text("SELECT 1"))
        return {"name": "database", "status": "ok", "detail": db.get_bind().dialect.name,
                "latency_ms": int((time.monotonic() - t0) * 1000)}
    except Exception as e:
        return {"name": "database", "status": "down", "detail": type(e).__name__, "latency_ms": None}


def _check_redis() -> dict:
    t0 = time.monotonic()
    try:
        cache.get_client().ping()
        return {"name": "redis", "status": "ok", "detail": None, "latency_ms": int((time.monotonic() - t0) * 1000)}
    except Exception as e:
        return {"name": "redis", "status": "down", "detail": type(e).__name__, "latency_ms": None}


def _migrations(db: Session) -> dict:
    try:
        from alembic.config import Config
        from alembic.runtime.migration import MigrationContext
        from alembic.script import ScriptDirectory
        here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        cfg = Config(os.path.join(here, "alembic.ini"))
        cfg.set_main_option("script_location", os.path.join(here, "alembic"))
        head = ScriptDirectory.from_config(cfg).get_current_head()
        current = MigrationContext.configure(db.connection()).get_current_revision()
        return {"current": current, "head": head, "up_to_date": current == head if current else None}
    except Exception:
        return {"current": None, "head": None, "up_to_date": None}


@router.get("/readyz", include_in_schema=False)
def readyz(db: Session = Depends(get_db)):
    ok = _check_db(db)["status"] == "ok" and _check_redis()["status"] == "ok"
    return JSONResponse({"status": "ready" if ok else "not_ready"}, status_code=200 if ok else 503)


@router.get("/admin/system")
def system(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_SYSTEM)):
    from app.ai import breaker
    from app.ai import secrets as secretbox
    from app.models import AIConnection, AIModel, AIRequestLog
    from app.services.email import MockEmailProvider, UnconfiguredEmailProvider, default_provider

    checks = [_check_db(db), _check_redis()]
    try:
        provider = default_provider()
        mail = "not_configured" if isinstance(provider, UnconfiguredEmailProvider) else \
            "degraded" if isinstance(provider, MockEmailProvider) else "ok"
        checks.append({"name": "mail", "status": mail, "detail": type(provider).__name__, "latency_ms": None})
    except Exception as e:
        checks.append({"name": "mail", "status": "unknown", "detail": type(e).__name__, "latency_ms": None})

    hb = None
    try:
        hb = cache.get_client().get("worker:content:heartbeat")
    except Exception:
        pass
    if hb:
        age = time.time() - float(hb)
        # Свежий сигнал значит «процесс жив», но не «обрабатывает очередь»:
        # воркер, ждущий БД или миграций, тоже сигналит (state != ready).
        from app.worker import workers_snapshot
        alive = workers_snapshot()
        ready = [w for w in alive if w.get("state") == "ready"]
        if age >= 120 or not alive:
            status, detail = "degraded", f"heartbeat {int(age)} s"
        elif ready:
            status, detail = "ok", f"готовы {len(ready)} из {len(alive)}; heartbeat {int(age)} s"
        else:
            w = alive[0]
            status, detail = "degraded", f"на связи {len(alive)}, готовых нет: {w.get('state')} — {w.get('detail') or ''}".rstrip(" —")
        checks.append({"name": "content_worker", "status": status, "detail": detail, "latency_ms": None})
    else:
        checks.append({"name": "content_worker", "status": "not_configured", "detail": "нет сигнала воркера",
                       "latency_ms": None})

    st = secretbox.status()
    checks.append({"name": "ai_secrets", "status": "ok" if st["configured"] else "not_configured",
                   "detail": st["active_version"], "latency_ms": None})
    try:
        failing = db.query(func.count(AIConnection.id)).filter(AIConnection.status == "active",
                                                               AIConnection.last_test_ok.is_(False)).scalar() or 0
        open_b = sum(1 for m in db.query(AIModel).filter(AIModel.status == "active").all()
                     if breaker.state(f"model:{m.id}")["open"])
        since = datetime.utcnow() - timedelta(hours=24)
        errs = db.query(func.count(AIRequestLog.id)).filter(AIRequestLog.created_at >= since,
                                                            AIRequestLog.status == "error",
                                                            AIRequestLog.is_test.is_(False)).scalar() or 0
        # Токены и оценка стоимости за 24 ч — из журнала запросов (реальные записи,
        # без тестового адаптера). cost_unknown — запросы без известной цены.
        agg = (db.query(func.count(AIRequestLog.id), func.coalesce(func.sum(AIRequestLog.input_tokens), 0),
                        func.coalesce(func.sum(AIRequestLog.output_tokens), 0))
               .filter(AIRequestLog.created_at >= since, AIRequestLog.is_test.is_(False),
                       AIRequestLog.status == "ok").one())
        costs = (db.query(AIRequestLog.currency, func.sum(AIRequestLog.cost))
                 .filter(AIRequestLog.created_at >= since, AIRequestLog.is_test.is_(False),
                         AIRequestLog.cost_known.is_(True)).group_by(AIRequestLog.currency).all())
        unknown = (db.query(func.count(AIRequestLog.id))
                   .filter(AIRequestLog.created_at >= since, AIRequestLog.is_test.is_(False),
                           AIRequestLog.status == "ok", AIRequestLog.cost_known.is_(False)).scalar() or 0)
        ai = {"connections_failing": failing, "open_breakers": open_b, "last_24h_errors": errs,
              "last_24h_ok": int(agg[0]), "last_24h_input_tokens": int(agg[1]), "last_24h_output_tokens": int(agg[2]),
              "last_24h_cost": [{"currency": c or "?", "amount": str(a_)} for c, a_ in costs if a_ is not None],
              "last_24h_cost_unknown": int(unknown)}
        checks.append({"name": "llm_providers", "status": "degraded" if failing or open_b else "ok",
                       "detail": None, "latency_ms": None})
    except Exception:
        ai = {"connections_failing": 0, "open_breakers": 0, "last_24h_errors": 0, "unavailable": True}

    snap = observability.snapshot()
    errors_by_class = snap.pop("errors_by_class")
    recent_errors = snap.pop("recent_errors", [])
    return {
        "version": os.getenv("APP_VERSION", "dev"), "environment": os.getenv("APP_ENV", "production"),
        "started_at": datetime.utcfromtimestamp(observability.STARTED_AT).isoformat(),
        "uptime_s": int(time.time() - observability.STARTED_AT),
        "checks": checks, "migrations": _migrations(db), "requests": snap, "errors_by_class": errors_by_class,
        "recent_errors": recent_errors,
        "ai": ai,
    }


# ------------------------------------------------------------------ очередь Content Studio
FAILED_STATUSES = ("failed_generation", "failed_validation", "failed_answer_check", "failed_duplicate")


@router.get("/admin/system/queue")
def queue_status(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_SYSTEM)):
    """Состояние фоновой генерации: воркеры (по heartbeat в Redis), задания по
    статусам, время обработки за 24 ч, последние ошибки. Только метаданные —
    без текстов промптов и черновиков."""
    from app.models import AIGenerationItem, AIGenerationOrder
    from app.worker import workers_snapshot, HEARTBEAT_TTL_S

    now = datetime.utcnow()
    counts = dict(db.query(AIGenerationItem.status, func.count(AIGenerationItem.id))
                  .join(AIGenerationOrder, AIGenerationOrder.id == AIGenerationItem.order_id)
                  .filter(AIGenerationOrder.provider == "gateway")
                  .group_by(AIGenerationItem.status).all())
    oldest_pending = (db.query(func.min(AIGenerationItem.created_at))
                      .join(AIGenerationOrder, AIGenerationOrder.id == AIGenerationItem.order_id)
                      .filter(AIGenerationOrder.provider == "gateway", AIGenerationItem.status == "pending").scalar())
    since = now - timedelta(hours=24)
    done = (db.query(AIGenerationItem.started_at, AIGenerationItem.finished_at, AIGenerationItem.status)
            .filter(AIGenerationItem.finished_at >= since, AIGenerationItem.started_at.isnot(None)).all())
    durations = sorted((f - s_).total_seconds() for s_, f, _ in done if f and s_ and f >= s_)
    stats_24h = {
        "finished": len(done),
        "ready": sum(1 for *_, st in done if st == "ready"),
        "failed": sum(1 for *_, st in done if st in FAILED_STATUSES),
        "cancelled": sum(1 for *_, st in done if st == "cancelled"),
        "avg_s": round(sum(durations) / len(durations), 1) if durations else None,
        "max_s": round(durations[-1], 1) if durations else None,
    }

    def row(i):
        return {"id": i.id, "order_id": i.order_id, "status": i.status, "attempts": i.attempts,
                "failure_reason": i.failure_reason, "locked_by": i.locked_by,
                "locked_until": i.locked_until, "cancel_requested": bool(i.cancel_requested),
                "started_at": i.started_at, "finished_at": i.finished_at, "retryable": i.task_id is None}

    running = (db.query(AIGenerationItem).filter(AIGenerationItem.status == "processing")
               .order_by(AIGenerationItem.started_at).limit(20).all())
    failed = (db.query(AIGenerationItem).filter(AIGenerationItem.status.in_(FAILED_STATUSES))
              .order_by(AIGenerationItem.id.desc()).limit(20).all())
    workers = workers_snapshot()
    # «Жив» (свежий сигнал) ≠ «может обрабатывать» (state=ready): воркер, ждущий
    # миграций или БД, сигналит, но очередь не разбирает.
    ready_workers = [w for w in workers if w.get("state") == "ready"]
    return {
        "workers": workers,
        "workers_ready": len(ready_workers),
        "heartbeat_ttl_s": HEARTBEAT_TTL_S,
        "counts": {
            "pending": counts.get("pending", 0),
            "processing": counts.get("processing", 0),
            "ready": counts.get("ready", 0),
            "failed": sum(counts.get(s, 0) for s in FAILED_STATUSES),
            "cancelled": counts.get("cancelled", 0),
        },
        "oldest_pending_age_s": int((now - oldest_pending).total_seconds()) if oldest_pending else None,
        "stats_24h": stats_24h,
        "running": [row(i) for i in running],
        "failed": [row(i) for i in failed],
        # Есть задания, а готовых к обработке воркеров нет — администратору нужно знать.
        "attention": bool(counts.get("pending", 0) and not ready_workers),
    }
