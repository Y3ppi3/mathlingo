"""
Реестр системных промптов (docs/AI_GATEWAY.md, «Промпты»).

* Черновики могут создавать superadmin и content_manager; публикуют и
  откатывают только superadmin.
* Шаблон — текст с $переменными из белого списка назначения; выражений и
  кода нет (app/ai/prompts.py). Правила безопасности и педагогики
  добавляются сервером и в реестре не редактируются (видны в предпросмотре).
* Предпросмотр не обращается к модели; тест — через шлюз с подтверждением.
"""
from __future__ import annotations

import difflib
from datetime import datetime
from typing import Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.ai import prompts
from app.ai.gateway import Actor, AIUnavailable, Gateway, get_gateway
from app.ai.types import ChatMessage, ChatRequest
from app.database import get_db
from app.models import Admin, AIPrompt, AIPromptVersion
from app.routes._admin_rbac import CAN_MANAGE_AI, CAN_VIEW_AI

router = APIRouter(prefix="/admin/ai/prompts", tags=["admin_ai_prompts"])


class DraftIn(BaseModel):
    content: str = Field(..., min_length=1, max_length=prompts.MAX_PROMPT_CHARS)
    note: Optional[str] = Field(None, max_length=300)


class PreviewIn(BaseModel):
    content: Optional[str] = Field(None, max_length=prompts.MAX_PROMPT_CHARS)
    version: Optional[int] = None
    values: Dict[str, str] = Field(default_factory=dict)


class PromptTestIn(PreviewIn):
    model_id: int
    user_text: str = Field(..., min_length=1, max_length=4000)
    max_tokens: int = Field(400, ge=16, le=4000)
    confirm_cost: bool = False


def _def(key: str) -> prompts.PromptDef:
    d = prompts.BUILTIN.get(key)
    if d is None:
        raise HTTPException(404, "Неизвестный промпт")
    return d


def _row(db: Session, key: str, create: bool = False) -> Optional[AIPrompt]:
    d = _def(key)
    p = db.query(AIPrompt).filter_by(key=key).first()
    if p is None and create:
        p = AIPrompt(key=key, purpose=d.purpose, description=d.description, allowed_vars=d.allowed_vars)
        db.add(p)
        db.flush()
    return p


def _version_out(v: AIPromptVersion) -> dict:
    return {"version": v.version, "status": v.status, "note": v.note, "author_admin_id": v.author_admin_id,
            "created_at": v.created_at, "published_at": v.published_at, "content": v.content}


@router.get("")
def list_prompts(db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    out = []
    for key, d in prompts.BUILTIN.items():
        p = db.query(AIPrompt).filter_by(key=key).first()
        drafts = db.query(func.count(AIPromptVersion.id)).filter_by(prompt_id=p.id, status="draft").scalar() if p else 0
        out.append({"key": key, "purpose": d.purpose, "description": d.description, "allowed_vars": d.allowed_vars,
                    "published_version": p.published_version if p else None, "drafts": drafts or 0,
                    "uses_builtin": not (p and p.published_version)})
    return out


@router.get("/{key}")
def get_prompt(key: str, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    d = _def(key)
    p = _row(db, key)
    versions = db.query(AIPromptVersion).filter_by(prompt_id=p.id).order_by(AIPromptVersion.version.desc()).all() if p else []
    text, ver = prompts.active_text(db, key)
    return {"key": key, "purpose": d.purpose, "description": d.description, "allowed_vars": d.allowed_vars,
            "builtin": d.default, "active_text": text, "active_version": ver,
            "guardrails": prompts.GUARDRAILS.get(d.purpose, prompts.GUARDRAILS["default"]),
            "versions": [_version_out(v) for v in versions]}


@router.post("/{key}/versions", status_code=201)
def create_draft(key: str, body: DraftIn, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    d = _def(key)
    errors = prompts.validate_template(body.content, d.allowed_vars)
    if errors:
        raise HTTPException(422, "; ".join(errors))
    p = _row(db, key, create=True)
    last = db.query(func.max(AIPromptVersion.version)).filter_by(prompt_id=p.id).scalar() or 0
    v = AIPromptVersion(prompt_id=p.id, version=last + 1, content=body.content, status="draft", note=body.note,
                        author_admin_id=current_admin.id, created_at=datetime.utcnow())
    db.add(v)
    db.commit()
    return _version_out(v)


def _publish(db: Session, key: str, version: int, admin: Admin) -> dict:
    p = _row(db, key)
    v = db.query(AIPromptVersion).filter_by(prompt_id=p.id, version=version).first() if p else None
    if v is None:
        raise HTTPException(404, "Версия не найдена")
    errors = prompts.validate_template(v.content, _def(key).allowed_vars)
    if errors:
        raise HTTPException(422, "; ".join(errors))
    for other in db.query(AIPromptVersion).filter_by(prompt_id=p.id, status="published").all():
        other.status = "archived"
    v.status, v.published_at = "published", datetime.utcnow()
    p.published_version = v.version
    db.commit()
    return _version_out(v)


@router.post("/{key}/versions/{version}/publish")
def publish(key: str, version: int, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    return _publish(db, key, version, current_admin)


@router.post("/{key}/rollback")
def rollback(key: str, body: Dict[str, int], db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI)):
    """Откат: снова опубликовать выбранную прежнюю версию. version=0 — вернуться к встроенному тексту."""
    version = int(body.get("version", -1))
    if version == 0:
        p = _row(db, key)
        if p is not None:
            for other in db.query(AIPromptVersion).filter_by(prompt_id=p.id, status="published").all():
                other.status = "archived"
            p.published_version = None
            db.commit()
        return {"version": None, "status": "builtin"}
    return _publish(db, key, version, current_admin)


@router.get("/{key}/diff")
def diff(key: str, a: int, b: int, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    """Построчный diff двух версий (0 — встроенный текст)."""
    d = _def(key)
    p = _row(db, key)

    def text(n: int) -> str:
        if n == 0:
            return d.default
        v = db.query(AIPromptVersion).filter_by(prompt_id=p.id, version=n).first() if p else None
        if v is None:
            raise HTTPException(404, f"Версия {n} не найдена")
        return v.content

    lines = list(difflib.unified_diff(text(a).splitlines(), text(b).splitlines(), f"v{a}", f"v{b}", lineterm=""))
    return {"a": a, "b": b, "diff": lines}


def _content_for(db: Session, key: str, body: PreviewIn) -> str:
    if body.content is not None:
        return body.content
    if body.version:
        p = _row(db, key)
        v = db.query(AIPromptVersion).filter_by(prompt_id=p.id, version=body.version).first() if p else None
        if v is None:
            raise HTTPException(404, "Версия не найдена")
        return v.content
    return prompts.active_text(db, key)[0]


@router.post("/{key}/preview")
def preview(key: str, body: PreviewIn, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_VIEW_AI)):
    d = _def(key)
    content = _content_for(db, key, body)
    errors = prompts.validate_template(content, d.allowed_vars)
    guard = prompts.GUARDRAILS.get(d.purpose, prompts.GUARDRAILS["default"])
    return {"errors": errors, "rendered": guard + "\n\n" + prompts.render(content, d.allowed_vars, body.values),
            "missing_values": [v for v in prompts.placeholders(content) if v not in body.values]}


@router.post("/{key}/test")
def test_prompt(key: str, body: PromptTestIn, db: Session = Depends(get_db), current_admin: Admin = Depends(CAN_MANAGE_AI),
                gateway: Gateway = Depends(get_gateway)):
    from app.models import AIConnection, AIModel
    from app.ai.providers.catalog import get as get_spec
    d = _def(key)
    content = _content_for(db, key, body)
    errors = prompts.validate_template(content, d.allowed_vars)
    if errors:
        raise HTTPException(422, "; ".join(errors))
    m = db.get(AIModel, body.model_id)
    conn = db.get(AIConnection, m.connection_id) if m else None
    spec = get_spec(conn.provider) if conn else None
    if spec is None:
        raise HTTPException(404, "Модель недоступна")
    if not spec.test_only and not body.confirm_cost:
        raise HTTPException(409, "Запрос к реальному провайдеру может быть платным. Подтвердите (confirm_cost).")
    system = prompts.GUARDRAILS.get(d.purpose, prompts.GUARDRAILS["default"]) + "\n\n" + \
        prompts.render(content, d.allowed_vars, body.values)
    req = ChatRequest(messages=[ChatMessage("user", body.user_text)], system=system, max_tokens=body.max_tokens)
    try:
        r = gateway.chat(db, "playground", req, Actor("admin", current_admin.id), only_model_id=m.id)
    except AIUnavailable as e:
        return {"ok": False, "reason": e.reason, "message": e.message}
    return {"ok": True, "text": r.text, "latency_ms": r.latency_ms, "input_tokens": r.input_tokens,
            "output_tokens": r.output_tokens, "is_test": r.is_test}
