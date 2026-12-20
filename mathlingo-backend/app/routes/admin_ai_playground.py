"""
AI Playground (docs/AI_PLAYGROUND.md): сравнение моделей на одном промпте
или на математическом наборе с детерминированной проверкой.

* Только superadmin и только при включённом флаге ai_playground.
* Запросы к реальным провайдерам — только с подтверждением стоимости
  (confirm_cost); оценка показывается заранее (/estimate), неизвестная цена
  — отдельное предупреждение.
* Параллельность ограничена; общий объём прогона ограничен (моделей ×
  заданий). Все вызовы идут через шлюз: лимиты, бюджет и журнал общие.
* Результаты тестового адаптера помечены is_test и не выдаются за реальные.
"""
from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from decimal import Decimal
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.ai import math_suite
from app.ai import settings as ai_settings
from app.ai.gateway import Actor, AIUnavailable, Gateway, estimate_cost, get_gateway
from app.ai.providers.catalog import get as get_spec
from app.ai.types import ChatMessage, ChatRequest
from app.database import get_db
from app.models import Admin, AIConnection, AIModel, AIPlaygroundRun, AIPlaygroundScenario
from app.routes._admin_rbac import CAN_MANAGE_AI
from app.services import cache, feature_flags

router = APIRouter(prefix="/admin/ai/playground", tags=["admin_ai_playground"],
                   dependencies=[Depends(feature_flags.require_feature("ai_playground"))])

MAX_CELLS = 60
MAX_TEXT_STORED = 4000
CANCEL_TTL_S = 900


def _cancel_key(admin_id: int, token: str) -> str:
    return f"ai:playground:cancel:{admin_id}:{token}"


class RunCancel(threading.Event):
    """
    Кооперативная отмена прогона: флаг в Redis, общий для всех процессов API.
    Проверяется шлюзом перед каждой попыткой, переходом к запасной модели и во
    время паузы между повторами, а прогоном — перед каждой ячейкой. Уже
    отправленный провайдеру запрос не прерывается (см. docs/AI_PLAYGROUND.md).
    """

    def __init__(self, admin_id: int, token: Optional[str]):
        super().__init__()
        self.key = _cancel_key(admin_id, token) if token else None

    def is_set(self) -> bool:  # noqa: D401
        if super().is_set():
            return True
        if self.key is None:
            return False
        try:
            if cache.get_client().get(self.key):
                super().set()
                return True
        except Exception:
            return False
        return False


class RunIn(BaseModel):
    model_ids: List[int] = Field(..., min_length=1, max_length=8)
    system: Optional[str] = Field(None, max_length=8000)
    prompt: Optional[str] = Field(None, max_length=8000)
    suite: Optional[str] = Field(None, pattern="^math$")
    items: Optional[List[str]] = None
    max_tokens: int = Field(600, ge=16, le=4000)
    temperature: Optional[float] = Field(None, ge=0, le=2)
    scenario_id: Optional[int] = None
    confirm_cost: bool = False
    # Ключ отмены, выбранный клиентом (POST /run/{token}/cancel).
    run_token: Optional[str] = Field(None, pattern="^[A-Za-z0-9_-]{8,64}$")


class ScenarioIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    system_prompt: Optional[str] = Field(None, max_length=8000)
    user_prompt: str = Field(..., min_length=1, max_length=8000)
    params: Dict[str, Any] = Field(default_factory=dict)


class RateIn(BaseModel):
    cell: int = Field(..., ge=0)
    rating: int = Field(..., ge=1, le=5)
    note: Optional[str] = Field(None, max_length=500)


def _models(db: Session, ids: List[int]):
    out = []
    for mid in dict.fromkeys(ids):
        m = db.get(AIModel, mid)
        conn = db.get(AIConnection, m.connection_id) if m else None
        spec = get_spec(conn.provider) if conn else None
        if m is None or spec is None:
            raise HTTPException(422, f"Модель {mid} недоступна")
        out.append((m, conn, spec))
    return out


def _cells(body: RunIn) -> List[dict]:
    if body.suite == "math":
        ids = body.items or [i.id for i in math_suite.SUITE]
        unknown = [i for i in ids if i not in math_suite.BY_ID]
        if unknown:
            raise HTTPException(422, f"Неизвестные задания: {', '.join(unknown)}")
        return [{"item": i, "prompt": math_suite.prompt_for(math_suite.BY_ID[i]),
                 "system": (body.system or "") + "\n" + math_suite.INSTRUCTION} for i in ids]
    if not body.prompt:
        raise HTTPException(422, "Нужен промпт или набор заданий")
    return [{"item": None, "prompt": body.prompt, "system": body.system}]


@router.get("/suites")
def suites(current_admin: Admin = Depends(CAN_MANAGE_AI)):
    return [{"id": "math", "title": "Математика: детерминированная проверка",
             "instruction": math_suite.INSTRUCTION, "items": [i.as_public() for i in math_suite.SUITE]}]


@router.post("/estimate")
def estimate(body: RunIn, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    cells = _cells(body)
    out, total, unknown = [], Decimal(0), []
    for m, conn, spec in _models(db, body.model_ids):
        chars = sum(len(c["prompt"]) + len(c["system"] or "") for c in cells)
        est = None if not m.input_price_per_mtok or not m.output_price_per_mtok else \
            sum((estimate_cost(m, len(c["prompt"]) + len(c["system"] or ""), body.max_tokens) or 0) for c in cells)
        if spec.test_only:
            est = Decimal(0)
        elif est is None:
            unknown.append(m.display_name)
        else:
            total += est
        out.append({"model_id": m.id, "name": m.display_name, "requests": len(cells), "input_chars": chars,
                    "estimate": str(est) if est is not None else None, "currency": m.currency, "is_test": spec.test_only})
    return {"models": out, "requests": len(cells) * len(out), "total_known": str(total), "unknown_price": unknown,
            "needs_confirmation": any(not o["is_test"] for o in out)}


@router.post("/run")
def run(body: RunIn, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI),
        gateway: Gateway = Depends(get_gateway)):
    limits = ai_settings.get(db, "limits")
    if len(set(body.model_ids)) > int(limits["playground_max_models"]):
        raise HTTPException(422, f"Не больше {limits['playground_max_models']} моделей за прогон")
    models = _models(db, body.model_ids)
    cells = _cells(body)
    if len(cells) * len(models) > MAX_CELLS:
        raise HTTPException(422, f"Слишком большой прогон (больше {MAX_CELLS} запросов)")
    if any(not spec.test_only for _, _, spec in models) and not body.confirm_cost:
        raise HTTPException(409, "Прогон обращается к реальным провайдерам и может быть платным. Подтвердите (confirm_cost).")
    db.commit()  # не держим соединение запроса на время прогона

    jobs = [(mi, ci) for mi in range(len(models)) for ci in range(len(cells))]
    cancel = RunCancel(current_admin.id, body.run_token)

    def one(job):
        mi, ci = job
        m, conn, spec = models[mi]
        cell = cells[ci]
        if cancel.is_set():  # ячейка ещё не начата — запрос не отправляется
            return {"model_id": m.id, "model": m.display_name, "provider": conn.provider, "item": cell["item"],
                    "is_test": spec.test_only, "ok": False, "error": "cancelled", "skipped": True,
                    "message": "Не выполнялось: прогон остановлен"}
        req = ChatRequest(messages=[ChatMessage("user", cell["prompt"])], system=cell["system"] or None,
                          max_tokens=body.max_tokens, temperature=body.temperature, timeout_s=60)
        row: Dict[str, Any] = {"model_id": m.id, "model": m.display_name, "provider": conn.provider,
                               "item": cell["item"], "is_test": spec.test_only}
        try:
            r = gateway.chat(db, "playground", req, Actor("admin", current_admin.id), only_model_id=m.id,
                             cancel=cancel)
            # Ответ пришёл, хотя остановка уже запрошена: запрос был у провайдера и
            # мог быть оплачен — результат сохраняется с пометкой, а не выбрасывается.
            if cancel.is_set():
                row["after_cancel"] = True
            row.update(ok=True, text=r.text[:MAX_TEXT_STORED], latency_ms=r.latency_ms, input_tokens=r.input_tokens,
                       output_tokens=r.output_tokens, cost=str(r.cost) if r.cost is not None else None,
                       currency=r.currency)
            if cell["item"]:
                row["check"] = math_suite.check(math_suite.BY_ID[cell["item"]], r.text)
        except AIUnavailable as e:
            row.update(ok=False, error=e.reason, message=e.message,
                       hops=[h.as_dict() for h in e.hops][-3:])
            if e.reason == "cancelled":
                # Остановлено между попытками: сколько неудачных попыток было до этого.
                row["attempts_before_cancel"] = sum(1 for h in e.hops if h.status == "error")
        return row

    workers = max(1, min(int(limits["max_concurrency"]), 4))
    if db.get_bind().dialect.name == "sqlite":  # одно соединение SQLite — без параллельных сессий
        workers = 1
    with ThreadPoolExecutor(max_workers=workers) as pool:
        results = list(pool.map(one, jobs))

    summary = []
    for m, conn, spec in models:
        rs = [r for r in results if r["model_id"] == m.id]
        checked = [r for r in rs if r.get("check")]
        lat = [r["latency_ms"] for r in rs if r.get("ok")]
        summary.append({
            "model_id": m.id, "model": m.display_name, "is_test": spec.test_only, "requests": len(rs),
            "errors": sum(not r.get("ok") for r in rs),
            "math_correct": sum(1 for r in checked if r["check"]["correct"] is True) if checked else None,
            "math_unparsed": sum(1 for r in checked if r["check"]["correct"] is None) if checked else None,
            "format_ok": sum(1 for r in checked if r["check"]["format_ok"]) if checked else None,
            "checked": len(checked) if checked else None,
            "avg_latency_ms": int(sum(lat) / len(lat)) if lat else None,
            "input_tokens": sum(r["input_tokens"] for r in rs if r.get("input_tokens") is not None) if rs else None,
            "output_tokens": sum(r["output_tokens"] for r in rs if r.get("output_tokens") is not None) if rs else None,
            "cost": str(sum(Decimal(r["cost"]) for r in rs if r.get("cost"))) if any(r.get("cost") for r in rs) else None,
            "cost_unknown": sum(1 for r in rs if r.get("ok") and r.get("cost") is None and not spec.test_only),
        })
    stopped = cancel.is_set()
    if body.run_token:
        try:
            cache.get_client().delete(_cancel_key(current_admin.id, body.run_token))
        except Exception:
            pass
    run_row = AIPlaygroundRun(scenario_id=body.scenario_id, suite=body.suite,
                              results={"cells": results, "summary": summary, "cancelled": stopped,
                                       "skipped": sum(1 for r in results if r.get("skipped")), "params": {
                                  "max_tokens": body.max_tokens, "temperature": body.temperature,
                                  "system": (body.system or "")[:2000], "prompt": (body.prompt or "")[:2000]}},
                              created_by_admin_id=current_admin.id, created_at=datetime.utcnow())
    db.add(run_row)
    db.commit()
    return {"id": run_row.id, **run_row.results}


@router.post("/run/{token}/cancel")
def cancel_run(token: str, current_admin: Admin = Depends(CAN_MANAGE_AI)):
    """
    Просит остановить прогон этого же сотрудника. Идемпотентно: повторный вызов
    ничего не меняет. Не означает, что провайдер прервал уже начатый запрос.
    """
    if not (8 <= len(token) <= 64) or not all(ch.isalnum() or ch in "_-" for ch in token):
        raise HTTPException(422, "Некорректный ключ прогона")
    try:
        cache.get_client().set(_cancel_key(current_admin.id, token), "1", ex=CANCEL_TTL_S)
    except Exception:
        raise HTTPException(503, "Хранилище отмены недоступно — прогон не остановлен")
    return {"cancel_requested": True}


@router.get("/runs")
def runs(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    rows = db.query(AIPlaygroundRun).order_by(AIPlaygroundRun.id.desc()).limit(30).all()
    return [{"id": r.id, "suite": r.suite, "created_at": r.created_at, "summary": (r.results or {}).get("summary", [])}
            for r in rows]


@router.get("/runs/{run_id}")
def run_detail(run_id: int, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    r = db.get(AIPlaygroundRun, run_id)
    if r is None:
        raise HTTPException(404, "Прогон не найден")
    return {"id": r.id, "suite": r.suite, "created_at": r.created_at, **(r.results or {})}


@router.post("/runs/{run_id}/rate")
def rate(run_id: int, body: RateIn, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    """Ручная оценка объяснения/педагогики (1–5): то, что код проверить не может."""
    r = db.get(AIPlaygroundRun, run_id)
    if r is None:
        raise HTTPException(404, "Прогон не найден")
    results = dict(r.results or {})
    cells = list(results.get("cells", []))
    if body.cell >= len(cells):
        raise HTTPException(422, "Нет такой ячейки")
    cells[body.cell] = {**cells[body.cell], "rating": body.rating, "rating_note": body.note,
                        "rated_by": current_admin.id}
    results["cells"] = cells
    r.results = results
    db.commit()
    return {"ok": True}


@router.get("/scenarios")
def scenarios(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    return [{"id": s.id, "name": s.name, "system_prompt": s.system_prompt, "user_prompt": s.user_prompt,
             "params": s.params, "created_at": s.created_at}
            for s in db.query(AIPlaygroundScenario).order_by(AIPlaygroundScenario.id.desc()).all()]


@router.post("/scenarios", status_code=201)
def save_scenario(body: ScenarioIn, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    s = AIPlaygroundScenario(name=body.name, system_prompt=body.system_prompt, user_prompt=body.user_prompt,
                             params={k: v for k, v in body.params.items() if k in ("max_tokens", "temperature", "model_ids")},
                             created_by_admin_id=current_admin.id, created_at=datetime.utcnow())
    db.add(s)
    db.commit()
    return {"id": s.id}


@router.delete("/scenarios/{sid}")
def delete_scenario(sid: int, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    s = db.get(AIPlaygroundScenario, sid)
    if s is None:
        raise HTTPException(404, "Сценарий не найден")
    db.delete(s)
    db.commit()
    return {"ok": True}
