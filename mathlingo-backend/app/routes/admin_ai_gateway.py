"""
Раздел «Искусственный интеллект» админки: подключения провайдеров, реестр
моделей, маршрутизация, лимиты, тестирование, расходы, журнал.
docs/AI_GATEWAY.md, docs/AI_SECURITY.md.

Безопасность:
* все изменения — superadmin (CAN_MANAGE_AI), CSRF и аудит — общими
  middleware для /admin;
* секреты принимаются только на запись; в ответах — has_secret и последние
  4 символа; при отсутствии ключа шифрования сохранение отклоняется (409);
* адрес API у публичных провайдеров не вводится; свой адрес — только из
  allowlist окружения сервера;
* открытие страниц не делает платных запросов: проверка подключения и тест
  модели — только по явному действию.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.ai import breaker, netguard
from app.ai import secrets as secretbox
from app.auth import assert_recent_auth
from app.ai import settings as ai_settings
from app.ai.gateway import Actor, AIUnavailable, Gateway, connection_secrets, get_gateway, price_known
from app.ai.providers import build_adapter
from app.ai.providers.catalog import get as get_spec
from app.ai.providers.catalog import validate_params, visible_providers
from app.ai.redact import redact
from app.services import ai_limits
from app.ai.types import KIND_LABELS, ChatMessage, ChatRequest, ProviderError
from app.database import get_db
from app.models import Admin, AIConnection, AIModel, AIRequestLog, AIRoute, AIUsageCounter
from app.routes._admin_rbac import CAN_MANAGE_AI, CAN_VIEW_AI

router = APIRouter(prefix="/admin/ai", tags=["admin_ai_gateway"])

MAX_SECRET_LEN = 4096


# ------------------------------------------------------------------ схемы
class ConnectionIn(BaseModel):
    provider: str = Field(..., max_length=32)
    name: str = Field(..., min_length=1, max_length=120)
    params: Dict[str, str] = Field(default_factory=dict)
    secrets: Dict[str, str] = Field(default_factory=dict)


class ConnectionPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    params: Optional[Dict[str, str]] = None
    # Пустая строка или отсутствие поля — оставить как есть; clear_secrets — удалить.
    secrets: Dict[str, str] = Field(default_factory=dict)
    clear_secrets: List[str] = Field(default_factory=list)
    status: Optional[str] = None


class ModelIn(BaseModel):
    connection_id: int
    model_id: str = Field(..., min_length=1, max_length=200, pattern=r"^[A-Za-z0-9._:/@+-]+$")
    display_name: Optional[str] = Field(None, max_length=200)
    status: str = "active"
    capabilities: Dict[str, bool] = Field(default_factory=dict)
    context_window: Optional[int] = Field(None, ge=1, le=100_000_000)
    max_output_tokens: Optional[int] = Field(None, ge=1, le=10_000_000)
    default_params: Dict[str, Any] = Field(default_factory=dict)
    priority: int = Field(100, ge=0, le=10000)
    input_price_per_mtok: Optional[Decimal] = Field(None, ge=0, le=100000)
    output_price_per_mtok: Optional[Decimal] = Field(None, ge=0, le=100000)
    currency: Optional[str] = Field(None, pattern=r"^[A-Z]{3}$")
    price_date: Optional[date] = None
    price_source: Optional[str] = Field(None, max_length=300)
    rpm_limit: Optional[int] = Field(None, ge=1, le=1_000_000)
    notes: Optional[str] = Field(None, max_length=1000)


class ModelPatch(BaseModel):
    display_name: Optional[str] = Field(None, max_length=200)
    status: Optional[str] = None
    capabilities: Optional[Dict[str, bool]] = None
    context_window: Optional[int] = Field(None, ge=1, le=100_000_000)
    max_output_tokens: Optional[int] = Field(None, ge=1, le=10_000_000)
    default_params: Optional[Dict[str, Any]] = None
    priority: Optional[int] = Field(None, ge=0, le=10000)
    input_price_per_mtok: Optional[Decimal] = Field(None, ge=0, le=100000)
    output_price_per_mtok: Optional[Decimal] = Field(None, ge=0, le=100000)
    currency: Optional[str] = Field(None, pattern=r"^[A-Z]{3}$")
    price_date: Optional[date] = None
    price_source: Optional[str] = Field(None, max_length=300)
    rpm_limit: Optional[int] = Field(None, ge=1, le=1_000_000)
    notes: Optional[str] = Field(None, max_length=1000)
    clear: List[str] = Field(default_factory=list)  # поля, которые сбросить в «неизвестно»


class RouteStep(BaseModel):
    model: int
    timeout_s: Optional[float] = Field(None, ge=1, le=120)
    max_tokens: Optional[int] = Field(None, ge=16, le=64000)


class RouteIn(BaseModel):
    enabled: bool = False
    chain: List[RouteStep] = Field(default_factory=list, max_length=6)
    allow_fallback: bool = True
    allow_external: bool = True
    max_cost_per_request: Optional[Decimal] = Field(None, ge=0, le=1000)


class TestIn(BaseModel):
    model_id: int
    prompt: str = Field(..., min_length=1, max_length=8000)
    system: Optional[str] = Field(None, max_length=8000)
    max_tokens: int = Field(300, ge=16, le=4000)
    temperature: Optional[float] = Field(None, ge=0, le=2)
    confirm_cost: bool = False


# ------------------------------------------------------------------ helpers
def _now() -> datetime:
    return datetime.utcnow()


def _conn_out(c: AIConnection) -> dict:
    spec = get_spec(c.provider)
    secret_fields = [f.name for f in spec.fields if f.secret] if spec else []
    return {
        "id": c.id, "provider": c.provider, "provider_label": spec.label if spec else c.provider,
        "name": c.name, "params": c.params or {}, "status": c.status,
        "secrets": {f: {"has_secret": bool((c.secrets or {}).get(f)), "hint": (c.secret_hints or {}).get(f),
                        "key_version": secretbox.key_version((c.secrets or {}).get(f) or "")} for f in secret_fields},
        "external": spec.external if spec else True, "local": spec.local if spec else False,
        "test_only": spec.test_only if spec else False,
        "last_test_at": c.last_test_at, "last_test_ok": c.last_test_ok, "last_test_message": c.last_test_message,
        "created_at": c.created_at, "updated_at": c.updated_at,
    }


def _model_out(m: AIModel, conn: Optional[AIConnection] = None) -> dict:
    return {
        "id": m.id, "connection_id": m.connection_id, "provider": conn.provider if conn else None,
        "connection_name": conn.name if conn else None, "model_id": m.model_id, "display_name": m.display_name,
        "status": m.status, "capabilities": m.capabilities or {}, "context_window": m.context_window,
        "max_output_tokens": m.max_output_tokens, "default_params": m.default_params or {},
        "priority": m.priority,
        "input_price_per_mtok": str(m.input_price_per_mtok) if m.input_price_per_mtok is not None else None,
        "output_price_per_mtok": str(m.output_price_per_mtok) if m.output_price_per_mtok is not None else None,
        "currency": m.currency, "price_date": m.price_date, "price_source": m.price_source,
        "price_known": price_known(m), "rpm_limit": m.rpm_limit, "notes": m.notes,
        "breaker": breaker.state(f"model:{m.id}"),
    }


def _get_conn(db: Session, conn_id: int) -> AIConnection:
    c = db.get(AIConnection, conn_id)
    if c is None or get_spec(c.provider) is None:
        raise HTTPException(404, "Подключение не найдено")
    return c


def _check_params(spec, params: Dict[str, str]) -> Dict[str, str]:
    allowed = {f.name for f in spec.fields if not f.secret}
    unknown = set(params) - allowed
    if unknown:
        raise HTTPException(422, f"Лишние поля: {', '.join(sorted(unknown))}")
    clean = {k: v.strip() for k, v in params.items() if isinstance(v, str) and v.strip()}
    errors = validate_params(spec, clean)
    if spec.custom_url:
        if not clean.get("base_url"):
            errors.append("Укажите адрес API")
        else:
            try:
                netguard.check_custom_base_url(clean["base_url"], local=spec.local)
            except ProviderError as e:
                errors.append(e.message)
    if errors:
        raise HTTPException(422, "; ".join(errors))
    return clean


def _store_secrets(c: AIConnection, spec, values: Dict[str, str]) -> None:
    allowed = {f.name for f in spec.fields if f.secret}
    if set(values) - allowed:
        raise HTTPException(422, "Неизвестное секретное поле")
    enc = dict(c.secrets or {})
    hints = dict(c.secret_hints or {})
    for name, value in values.items():
        value = (value or "").strip()
        if not value:
            continue
        if len(value) > MAX_SECRET_LEN or any(ch in value for ch in "\r\n\0"):
            raise HTTPException(422, "Недопустимое значение секрета")
        try:
            enc[name] = secretbox.encrypt(value, c.uid, name)
        except secretbox.SecretsUnavailable:
            raise HTTPException(409, "Шифрование секретов не настроено на сервере (AI_SECRETS_KEYS). "
                                     "Секрет не сохранён.")
        hints[name] = secretbox.mask(value)
    c.secrets, c.secret_hints = enc, hints


# ------------------------------------------------------------------ каталог и сводка
@router.get("/catalog")
def catalog(current_admin: Admin = Depends(CAN_VIEW_AI)):
    return {
        "providers": [p.as_dict() for p in visible_providers()],
        "secrets": secretbox.status(),
        "local_mode": netguard.local_mode_enabled(),
        "local_endpoints": netguard.local_endpoints() if current_admin.role == "superadmin" else [],
        "custom_hosts": netguard.custom_hosts() if current_admin.role == "superadmin" else [],
        "purposes": ai_settings.PURPOSES,
        "assistant_modes": list(ai_settings.ASSISTANT_MODES),
    }


@router.get("/overview")
def overview(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    since = _now() - timedelta(hours=24)
    q = db.query(
        func.count(AIRequestLog.id),
        func.sum(case((AIRequestLog.status == "ok", 1), else_=0)),
        func.sum(case((AIRequestLog.status == "error", 1), else_=0)),
        func.avg(case((AIRequestLog.status == "ok", AIRequestLog.latency_ms), else_=None)),
    ).filter(AIRequestLog.created_at >= since, AIRequestLog.is_test.is_(False)).one()
    test_attempts = db.query(func.count(AIRequestLog.id)).filter(
        AIRequestLog.created_at >= since, AIRequestLog.is_test.is_(True)).scalar() or 0
    routes = db.query(AIRoute).all()
    conns = db.query(AIConnection).filter(AIConnection.status != "archived").all()
    open_breakers = [m.id for m in db.query(AIModel).filter(AIModel.status == "active").all()
                     if breaker.state(f"model:{m.id}")["open"]]
    return {
        "secrets": secretbox.status(),
        "connections": {"total": len(conns), "active": sum(c.status == "active" for c in conns),
                        "failing": sum(c.last_test_ok is False for c in conns)},
        "routes": {r.purpose: {"enabled": r.enabled, "steps": len(r.chain or [])} for r in routes},
        "assistant": ai_settings.get(db, "assistant"),
        # Только реальные провайдеры; запросы к тестовому адаптеру — отдельно.
        "last_24h": {"attempts": q[0] or 0, "ok": int(q[1] or 0), "errors": int(q[2] or 0),
                     "avg_latency_ms": int(q[3]) if q[3] is not None else None, "test_attempts": test_attempts},
        "open_breakers": open_breakers,
    }


# ------------------------------------------------------------------ подключения
@router.get("/connections")
def list_connections(include_archived: bool = False, db: Session = Depends(get_db),
                     current_admin: Admin = Depends(CAN_MANAGE_AI)):
    q = db.query(AIConnection)
    if not include_archived:
        q = q.filter(AIConnection.status != "archived")
    return [_conn_out(c) for c in q.order_by(AIConnection.id).all() if get_spec(c.provider)]


@router.post("/connections", status_code=201)
def create_connection(body: ConnectionIn, request: Request, db: Session = Depends(get_db),
                      current_admin: Admin = Depends(CAN_MANAGE_AI)):
    if any((v or "").strip() for v in body.secrets.values()):
        assert_recent_auth(request)  # ввод ключа — чувствительное действие (docs/ADMIN_MFA.md)
    spec = get_spec(body.provider)
    if spec is None:
        raise HTTPException(422, "Неизвестный провайдер")
    params = _check_params(spec, body.params)
    c = AIConnection(uid=str(uuid.uuid4()), provider=spec.key, name=body.name.strip(), params=params,
                     secrets={}, secret_hints={}, status="active", created_by_admin_id=current_admin.id,
                     created_at=_now(), updated_at=_now())
    _store_secrets(c, spec, body.secrets)
    db.add(c)
    db.commit()
    return _conn_out(c)


@router.patch("/connections/{conn_id}")
def update_connection(conn_id: int, body: ConnectionPatch, request: Request, db: Session = Depends(get_db),
                      current_admin: Admin = Depends(CAN_MANAGE_AI)):
    if body.clear_secrets or any((v or "").strip() for v in body.secrets.values()):
        assert_recent_auth(request)  # замена или удаление ключа
    c = _get_conn(db, conn_id)
    spec = get_spec(c.provider)
    if c.status == "archived" and body.status != "active":
        raise HTTPException(409, "Подключение в архиве")
    if body.name is not None:
        c.name = body.name.strip()
    if body.params is not None:
        c.params = _check_params(spec, body.params)
    if body.clear_secrets:
        enc, hints = dict(c.secrets or {}), dict(c.secret_hints or {})
        for f in body.clear_secrets:
            enc.pop(f, None)
            hints.pop(f, None)
        c.secrets, c.secret_hints = enc, hints
    _store_secrets(c, spec, body.secrets)
    if body.status is not None:
        if body.status not in ("active", "disabled"):
            raise HTTPException(422, "Статус: active или disabled (архив — отдельным действием)")
        c.status = body.status
    c.updated_at = _now()
    db.commit()
    return _conn_out(c)


@router.post("/connections/{conn_id}/archive")
def archive_connection(conn_id: int, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    """Архив: подключение выключается, сохранённые секреты удаляются безвозвратно."""
    c = _get_conn(db, conn_id)
    c.status = "archived"
    c.secrets, c.secret_hints = {}, {}
    c.updated_at = _now()
    for m in db.query(AIModel).filter(AIModel.connection_id == c.id).all():
        m.status = "disabled"
    db.commit()
    return _conn_out(c)


def _adapter_for(c: AIConnection, gateway: Gateway, timeout: float = 15.0):
    spec = get_spec(c.provider)
    secrets = connection_secrets(c)  # сохранённые или из окружения
    missing = [f.label for f in spec.fields if f.secret and f.required and not secrets.get(f.name)]
    if missing:
        raise ProviderError("config", f"Не заполнено: {', '.join(missing)}")
    return build_adapter(spec, c.params or {}, secrets, connection_uid=c.uid, timeout=timeout,
                         transport=gateway.transport, resolver=gateway.resolver)


@router.post("/connections/{conn_id}/test")
def test_connection(conn_id: int, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI),
                    gateway: Gateway = Depends(get_gateway)):
    """Проверка без генерации (список моделей). Не тратит токены там, где API это позволяет."""
    c = _get_conn(db, conn_id)
    adapter = None
    try:
        adapter = _adapter_for(c, gateway)
        result = adapter.test_connection()
        ok, message = result.get("ok"), result.get("note") or f"Доступно моделей: {result.get('models')}"
        kind = None
    except ProviderError as e:
        kind = e.kind
        ok, message = False, f"{e.kind} — {KIND_LABELS.get(e.kind, e.kind)}: {e.message}"
    finally:
        if adapter is not None:
            adapter.ctx.http.close()
    c.last_test_at, c.last_test_ok, c.last_test_message = _now(), ok, redact(message)[:500]
    db.commit()
    return {"ok": ok, "kind": kind, "message": c.last_test_message, "checked_at": c.last_test_at}


@router.get("/connections/{conn_id}/remote-models")
def remote_models(conn_id: int, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI),
                  gateway: Gateway = Depends(get_gateway)):
    c = _get_conn(db, conn_id)
    adapter = None
    try:
        adapter = _adapter_for(c, gateway)
        items = adapter.list_models()
    except ProviderError as e:
        raise HTTPException(502, f"{e.kind} — {KIND_LABELS.get(e.kind, e.kind)}: {redact(e.message)}")
    finally:
        if adapter is not None:
            adapter.ctx.http.close()
    known = {m.model_id for m in db.query(AIModel).filter(AIModel.connection_id == c.id).all()}
    return [{**m, "registered": m["id"] in known} for m in items]


@router.post("/secrets/rotate")
def rotate_secrets(request: Request, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    """Перешифровать все секреты активным ключом (после добавления нового ключа в AI_SECRETS_KEYS):
    ключи подключений AI и секреты MFA сотрудников."""
    assert_recent_auth(request)
    st = secretbox.status()
    if not st["configured"]:
        raise HTTPException(409, "Шифрование секретов не настроено")
    rotated, failed = 0, 0
    for c in db.query(AIConnection).all():
        enc = dict(c.secrets or {})
        for name, token in list(enc.items()):
            if not secretbox.needs_rotation(token):
                continue
            try:
                enc[name] = secretbox.encrypt(secretbox.decrypt(token, c.uid, name), c.uid, name)
                rotated += 1
            except secretbox.SecretsUnavailable:
                failed += 1
        c.secrets = enc
    db.commit()
    from app.services import mfa
    try:
        mfa_rotated = mfa.reencrypt_all(db)
    except secretbox.SecretsUnavailable:
        db.rollback()
        mfa_rotated, failed = 0, failed + 1
    return {"rotated": rotated + mfa_rotated, "mfa_rotated": mfa_rotated, "failed": failed,
            "active_version": st["active_version"]}


# ------------------------------------------------------------------ модели
@router.get("/models")
def list_models(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    conns = {c.id: c for c in db.query(AIConnection).all()}
    return [_model_out(m, conns.get(m.connection_id))
            for m in db.query(AIModel).order_by(AIModel.priority, AIModel.id).all()
            if conns.get(m.connection_id) and get_spec(conns[m.connection_id].provider)]


@router.post("/models", status_code=201)
def create_model(body: ModelIn, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    c = _get_conn(db, body.connection_id)
    if c.status == "archived":
        raise HTTPException(409, "Подключение в архиве")
    if body.status not in AIModel.STATUSES:
        raise HTTPException(422, "Недопустимый статус")
    if db.query(AIModel).filter_by(connection_id=c.id, model_id=body.model_id).first():
        raise HTTPException(409, "Модель уже есть в реестре")
    data = body.model_dump()
    data["display_name"] = data.get("display_name") or body.model_id
    if (data["input_price_per_mtok"] is not None or data["output_price_per_mtok"] is not None) and not data["currency"]:
        raise HTTPException(422, "Для цены укажите валюту")
    m = AIModel(**data, created_at=_now(), updated_at=_now())
    db.add(m)
    db.commit()
    return _model_out(m, c)


@router.patch("/models/{model_id}")
def update_model(model_id: int, body: ModelPatch, db: Session = Depends(get_db),
                 current_admin: Admin = Depends(CAN_MANAGE_AI)):
    m = db.get(AIModel, model_id)
    if m is None:
        raise HTTPException(404, "Модель не найдена")
    data = body.model_dump(exclude_unset=True)
    clear = set(data.pop("clear", []) or [])
    nullable = {"context_window", "max_output_tokens", "input_price_per_mtok", "output_price_per_mtok",
                "currency", "price_date", "price_source", "rpm_limit", "notes"}
    if clear - nullable:
        raise HTTPException(422, "Эти поля нельзя сбросить")
    if "status" in data and data["status"] not in AIModel.STATUSES:
        raise HTTPException(422, "Недопустимый статус")
    for k, v in data.items():
        if v is not None:
            setattr(m, k, v)
    for k in clear:
        setattr(m, k, None)
    if (m.input_price_per_mtok is not None or m.output_price_per_mtok is not None) and not m.currency:
        raise HTTPException(422, "Для цены укажите валюту")
    m.updated_at = _now()
    db.commit()
    return _model_out(m, db.get(AIConnection, m.connection_id))


@router.post("/models/{model_id}/reset-breaker")
def reset_breaker(model_id: int, current_admin: Admin = Depends(CAN_MANAGE_AI)):
    breaker.reset(f"model:{model_id}")
    return {"ok": True}


# ------------------------------------------------------------------ маршруты
def _route_out(r: Optional[AIRoute], purpose: str) -> dict:
    return {"purpose": purpose, "label": ai_settings.PURPOSES[purpose],
            "enabled": bool(r and r.enabled), "chain": (r.chain if r else []) or [],
            "allow_fallback": r.allow_fallback if r else True, "allow_external": r.allow_external if r else True,
            "max_cost_per_request": str(r.max_cost_per_request) if r and r.max_cost_per_request is not None else None,
            "updated_at": r.updated_at if r else None}


@router.get("/routes")
def list_routes(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    rows = {r.purpose: r for r in db.query(AIRoute).all()}
    return [_route_out(rows.get(p), p) for p in ai_settings.PURPOSES]


@router.put("/routes/{purpose}")
def put_route(purpose: str, body: RouteIn, db: Session = Depends(get_db),
              current_admin: Admin = Depends(CAN_MANAGE_AI)):
    if purpose not in ai_settings.PURPOSES:
        raise HTTPException(404, "Неизвестное назначение")
    max_chain = int(ai_settings.get(db, "resilience")["max_chain"])
    if len(body.chain) > max_chain:
        raise HTTPException(422, f"Не больше {max_chain} моделей в цепочке")
    ids = [s.model for s in body.chain]
    if len(set(ids)) != len(ids):
        raise HTTPException(422, "Модель повторяется в цепочке")
    for step in body.chain:
        m = db.get(AIModel, step.model)
        if m is None:
            raise HTTPException(422, f"Модель {step.model} не найдена")
        conn = db.get(AIConnection, m.connection_id)
        spec = get_spec(conn.provider) if conn else None
        if spec is None:
            raise HTTPException(422, f"Провайдер модели {m.model_id} недоступен")
        if not body.allow_external and spec.external:
            raise HTTPException(422, f"{m.model_id}: внешний провайдер, а маршрут разрешает только локальные")
    if body.enabled and not body.chain:
        raise HTTPException(422, "Включённому маршруту нужна хотя бы одна модель")
    r = db.query(AIRoute).filter_by(purpose=purpose).first()
    if r is None:
        r = AIRoute(purpose=purpose)
        db.add(r)
    r.enabled, r.allow_fallback, r.allow_external = body.enabled, body.allow_fallback, body.allow_external
    r.chain = [s.model_dump(exclude_none=True) for s in body.chain]
    r.max_cost_per_request = body.max_cost_per_request
    r.updated_by_admin_id, r.updated_at = current_admin.id, _now()
    db.commit()
    return _route_out(r, purpose)


# ------------------------------------------------------------------ настройки
@router.get("/settings")
def get_settings(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    return {k: ai_settings.get(db, k) for k in ai_settings.DEFAULTS}


@router.put("/settings/{key}")
def put_settings(key: str, body: Dict[str, Any], db: Session = Depends(get_db),
                 current_admin: Admin = Depends(CAN_MANAGE_AI)):
    if key not in ai_settings.DEFAULTS:
        raise HTTPException(404, "Неизвестный раздел")
    try:
        return ai_settings.put(db, key, body, current_admin.id)
    except (ValueError, TypeError) as e:
        raise HTTPException(422, str(e))


@router.get("/limits")
def limits_status(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    """Расход по каждому действующему лимиту, сброс (UTC) и явные «нет данных» (docs/AI_LIMITS.md)."""
    return ai_limits.status(db, current_admin.id)


@router.post("/limits/preview")
def limits_preview(body: Dict[str, Any], db: Session = Depends(get_db),
                   current_admin: Admin = Depends(CAN_MANAGE_AI)):
    """Какие из предлагаемых лимитов ниже уже израсходованного — до сохранения."""
    return {"warnings": ai_limits.warnings_for(db, body, current_admin.id)}


# ------------------------------------------------------------------ тестирование
@router.post("/test")
def test_model(body: TestIn, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI),
               gateway: Gateway = Depends(get_gateway)):
    """Один запрос к выбранной модели (платный у реальных провайдеров)."""
    m = db.get(AIModel, body.model_id)
    if m is None:
        raise HTTPException(404, "Модель не найдена")
    conn = db.get(AIConnection, m.connection_id)
    spec = get_spec(conn.provider) if conn else None
    if spec is None:
        raise HTTPException(404, "Провайдер недоступен")
    if not spec.test_only and not body.confirm_cost:
        raise HTTPException(409, "Запрос к реальному провайдеру может быть платным. Подтвердите (confirm_cost).")
    req = ChatRequest(messages=[ChatMessage("user", body.prompt)], system=body.system,
                      max_tokens=body.max_tokens, temperature=body.temperature)
    try:
        r = gateway.chat(db, "playground", req, Actor("admin", current_admin.id), only_model_id=m.id)
    except AIUnavailable as e:
        return {"ok": False, "reason": e.reason, "message": e.message, "hops": [h.as_dict() for h in e.hops]}
    return {"ok": True, "text": r.text, "provider": r.provider, "model": r.model, "latency_ms": r.latency_ms,
            "input_tokens": r.input_tokens, "output_tokens": r.output_tokens,
            "cost": str(r.cost) if r.cost is not None else None, "currency": r.currency, "is_test": r.is_test}


# ------------------------------------------------------------------ расходы и журнал
@router.get("/usage")
def usage(days: int = Query(30, ge=1, le=366), group_by: str = Query("model", pattern="^(model|provider|purpose|day)$"),
          date_from: Optional[date] = Query(None), date_to: Optional[date] = Query(None),
          db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    """
    Агрегаты по журналу; строки тестового адаптера (is_test) — отдельно от реальных.
    tokens_reported — только сообщённые провайдером;
    attempts_without_usage показывает, сколько успешных запросов без данных о
    токенах. cost — сумма известных стоимостей; cost_unknown — число
    успешных запросов без цены.
    """
    # Явный диапазон — календарные сутки UTC (те же границы, что у счётчиков
    # лимитов); иначе — скользящие `days` суток (прежнее поведение).
    until = None
    if date_from or date_to:
        d_to = date_to or _now().date()
        d_from = date_from or d_to
        if d_from > d_to or (d_to - d_from).days > 366:
            raise HTTPException(422, "Некорректный период")
        since = datetime(d_from.year, d_from.month, d_from.day)
        until = datetime(d_to.year, d_to.month, d_to.day) + timedelta(days=1)
    else:
        since = _now() - timedelta(days=days)
    key = {"model": AIRequestLog.model, "provider": AIRequestLog.provider, "purpose": AIRequestLog.purpose,
           "day": func.date(AIRequestLog.created_at)}[group_by]
    ok = AIRequestLog.status == "ok"
    rows = db.query(
        key.label("key"), AIRequestLog.currency,
        func.count(AIRequestLog.id),
        func.sum(case((ok, 1), else_=0)),
        func.sum(case((AIRequestLog.status == "error", 1), else_=0)),
        func.sum(AIRequestLog.input_tokens), func.sum(AIRequestLog.output_tokens),
        func.sum(case((ok & AIRequestLog.input_tokens.is_(None), 1), else_=0)),
        func.sum(AIRequestLog.cost),
        func.sum(case((ok & AIRequestLog.cost_known.is_(False), 1), else_=0)),
        func.avg(case((ok, AIRequestLog.latency_ms), else_=None)),
        AIRequestLog.is_test,
        func.sum(case((ok & (AIRequestLog.hop > 0), 1), else_=0)),
    ).filter(AIRequestLog.created_at >= since, *( [AIRequestLog.created_at < until] if until else [])) \
        .group_by(key, AIRequestLog.currency, AIRequestLog.is_test) \
        .order_by(AIRequestLog.is_test, key).all()
    day, month = (f"day:{_now():%Y-%m-%d}", f"month:{_now():%Y-%m}")
    counters = db.query(AIUsageCounter).filter(AIUsageCounter.scope == "global",
                                               AIUsageCounter.period_key.in_([day, month])).all()
    return {
        "days": days, "group_by": group_by,
        "rows": [{"key": str(r[0]) if r[0] is not None else None, "currency": r[1], "attempts": r[2],
                  "ok": int(r[3] or 0), "errors": int(r[4] or 0),
                  "input_tokens_reported": int(r[5]) if r[5] is not None else None,
                  "output_tokens_reported": int(r[6]) if r[6] is not None else None,
                  "ok_without_usage": int(r[7] or 0), "cost": str(r[8]) if r[8] is not None else None,
                  "ok_cost_unknown": int(r[9] or 0), "avg_latency_ms": int(r[10]) if r[10] is not None else None,
                  # Строки тестового адаптера: числа токенов — оценка mock, не данные провайдера.
                  "is_test": bool(r[11]),
                  # успешные ответы не с первой модели цепочки
                  "fallback_ok": int(r[12] or 0)} for r in rows],
        "range": {"from": since.isoformat() + "Z", "to": (until or _now()).isoformat() + "Z", "timezone": "UTC"},
        "counters": {c.period_key: {"requests": c.requests, "reserved_requests": c.reserved_requests,
                                    "cost_charged": str(c.cost), "reserved_cost": str(c.reserved_cost)}
                     for c in counters},
        "limits": ai_settings.get(db, "limits"),
    }


@router.get("/logs")
def logs(page: int = Query(1, ge=1, le=10000), page_size: int = Query(50, ge=1, le=200),
         purpose: Optional[str] = None, status: Optional[str] = None, provider: Optional[str] = None,
         db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    q = db.query(AIRequestLog)
    if purpose:
        q = q.filter(AIRequestLog.purpose == purpose)
    if status:
        q = q.filter(AIRequestLog.status == status)
    if provider:
        q = q.filter(AIRequestLog.provider == provider)
    total = q.count()
    items = q.order_by(AIRequestLog.id.desc()).offset((page - 1) * page_size).limit(page_size).all()
    cols = ("id", "created_at", "request_id", "purpose", "provider", "model", "hop", "attempt", "status",
            "error_kind", "error_message", "latency_ms", "input_tokens", "output_tokens", "currency",
            "cost_known", "actor_kind", "actor_ref", "is_test")
    return {"total": total, "page": page, "page_size": page_size,
            "items": [{**{c: getattr(i, c) for c in cols}, "cost": str(i.cost) if i.cost is not None else None}
                      for i in items]}
