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
        checks.append({"name": "content_worker", "status": "ok" if age < 120 else "degraded",
                       "detail": f"heartbeat {int(age)} s", "latency_ms": None})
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
        ai = {"connections_failing": failing, "open_breakers": open_b, "last_24h_errors": errs}
        checks.append({"name": "llm_providers", "status": "degraded" if failing or open_b else "ok",
                       "detail": None, "latency_ms": None})
    except Exception:
        ai = {"connections_failing": 0, "open_breakers": 0, "last_24h_errors": 0}

    snap = observability.snapshot()
    errors_by_class = snap.pop("errors_by_class")
    return {
        "version": os.getenv("APP_VERSION", "dev"), "environment": os.getenv("APP_ENV", "production"),
        "started_at": datetime.utcfromtimestamp(observability.STARTED_AT).isoformat(),
        "uptime_s": int(time.time() - observability.STARTED_AT),
        "checks": checks, "migrations": _migrations(db), "requests": snap, "errors_by_class": errors_by_class,
        "ai": ai,
    }
