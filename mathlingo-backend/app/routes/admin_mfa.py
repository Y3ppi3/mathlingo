"""
MFA сотрудников и повторная аутентификация (docs/ADMIN_MFA.md).

    POST /admin/login/mfa          второй шаг входа (код или код восстановления)
    POST /admin/reauth             подтвердить вход для чувствительного действия
    GET  /admin/mfa                состояние
    POST /admin/mfa/setup          новый секрет (только после недавнего входа)
    POST /admin/mfa/enable         подтвердить кодом → коды восстановления (один раз)
    POST /admin/mfa/recovery-codes новые коды восстановления (старые перестают работать)
    POST /admin/mfa/disable        выключить (пароль + код; не для обязательной роли)

Включение, выключение и вход по коду восстановления завершают все прочие сессии
сотрудника (token_valid_after), текущая получает новый токен.
"""
import logging
from typing import Optional

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.auth import (
    ADMIN_COOKIE, MFA_PENDING_COOKIE, decode_token, get_admin_current_user, invalidate_all_sessions,
    require_recent_auth, revoke_token, verify_password,
)
from app.config import COOKIE_SAMESITE, COOKIE_SECURE
from app.database import get_db
from app.models import Admin
from app.routes.admin import _admin_payload, _set_admin_cookie
from app.services import mfa, rate_limit

router = APIRouter(prefix="/admin", tags=["admin_mfa"])
security_log = logging.getLogger("mathlingo.security")


class CodeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: Optional[str] = Field(default=None, max_length=12)
    recovery_code: Optional[str] = Field(default=None, max_length=24)


class ReauthIn(CodeIn):
    password: str = Field(min_length=1, max_length=128)


def _err(e: mfa.MFAError, status_code: int = 400):
    return HTTPException(status_code=status_code, detail={"code": e.code, "message": e.message})


def _limit(request: Request, admin: Admin) -> None:
    rate_limit.check(request, [(rate_limit.ADMIN_MFA_PER_ACCOUNT, str(admin.id)),
                               (rate_limit.ADMIN_MFA_PER_IP, rate_limit.client_ip(request))])


def _rotate_session(request: Request, response: Response, db: Session, admin: Admin, amr) -> None:
    """Все прежние сессии сотрудника недействительны; текущему — новая кука."""
    revoke_token(request.cookies.get(ADMIN_COOKIE))
    invalidate_all_sessions(admin)
    db.commit()
    _set_admin_cookie(response, admin, amr=amr)


@router.post("/login/mfa", response_model=None)
def login_mfa(body: CodeIn, request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(MFA_PENDING_COOKIE)
    try:
        payload = decode_token(token) if token else None
    except jwt.PyJWTError:
        payload = None
    if not payload or payload.get("purpose") != "admin_mfa":
        raise HTTPException(status_code=401, detail={"code": "mfa_session_expired",
                                                     "message": "Время на ввод кода истекло — войдите заново"})
    admin = db.query(Admin).filter(Admin.email == payload.get("sub")).first()
    if admin is None or not admin.is_active:
        raise HTTPException(status_code=401, detail={"code": "mfa_session_expired", "message": "Войдите заново"})
    _limit(request, admin)
    try:
        method = mfa.verify(db, admin, body.code, body.recovery_code)
    except mfa.MFAError as e:
        security_log.warning("mfa_failed admin_id=%s ip=%r", admin.id, rate_limit.client_ip(request))
        raise _err(e, 401)
    revoke_token(token)
    response.delete_cookie(key=MFA_PENDING_COOKIE, path="/", secure=COOKIE_SECURE, samesite=COOKIE_SAMESITE, httponly=True)
    rate_limit.reset(rate_limit.ADMIN_MFA_PER_ACCOUNT, str(admin.id))
    if method == "recovery":
        # Код восстановления — признак, что телефон потерян: закрываем прочие сессии.
        invalidate_all_sessions(admin)
        db.commit()
        security_log.warning("mfa_recovery_code_used admin_id=%s left=%s", admin.id,
                             mfa.status(db, admin)["recovery_remaining"])
    _set_admin_cookie(response, admin, amr=("pwd", method))
    security_log.info("login_succeeded kind=admin admin_id=%s mfa=%s", admin.id, method)
    return _admin_payload(admin)


@router.post("/reauth")
def reauth(body: ReauthIn, request: Request, response: Response, db: Session = Depends(get_db),
           admin: Admin = Depends(get_admin_current_user)):
    _limit(request, admin)
    if not verify_password(body.password, admin.hashed_password):
        security_log.warning("reauth_failed admin_id=%s", admin.id)
        raise HTTPException(status_code=403, detail={"code": "reauth_invalid", "message": "Неверный пароль или код"})
    amr = ["pwd"]
    if mfa.is_enabled(db, admin.id):
        try:
            amr.append(mfa.verify(db, admin, body.code, body.recovery_code))
        except mfa.MFAError:
            raise HTTPException(status_code=403, detail={"code": "reauth_invalid", "message": "Неверный пароль или код"})
    revoke_token(request.cookies.get(ADMIN_COOKIE))
    _set_admin_cookie(response, admin, amr=amr)
    rate_limit.reset(rate_limit.ADMIN_MFA_PER_ACCOUNT, str(admin.id))
    return {"ok": True}


@router.get("/mfa")
def mfa_status(db: Session = Depends(get_db), admin: Admin = Depends(get_admin_current_user)):
    return mfa.status(db, admin)


@router.post("/mfa/setup")
def mfa_setup(db: Session = Depends(get_db), admin: Admin = Depends(require_recent_auth)):
    try:
        secret, uri = mfa.begin_setup(db, admin)
    except mfa.MFAError as e:
        raise _err(e, 409)
    # Секрет показывается один раз и только самому сотруднику — для приложения-аутентификатора.
    return {"secret": secret, "otpauth_uri": uri}


@router.post("/mfa/enable")
def mfa_enable(body: CodeIn, request: Request, response: Response, db: Session = Depends(get_db),
               admin: Admin = Depends(get_admin_current_user)):
    _limit(request, admin)
    try:
        codes = mfa.confirm_setup(db, admin, body.code or "")
    except mfa.MFAError as e:
        raise _err(e)
    rate_limit.reset(rate_limit.ADMIN_MFA_PER_ACCOUNT, str(admin.id))
    _rotate_session(request, response, db, admin, amr=("pwd", "otp"))
    security_log.info("mfa_enabled admin_id=%s", admin.id)
    return {"recovery_codes": codes}


@router.post("/mfa/recovery-codes")
def mfa_recovery_codes(body: CodeIn, request: Request, db: Session = Depends(get_db),
                       admin: Admin = Depends(require_recent_auth)):
    _limit(request, admin)
    try:
        mfa.verify(db, admin, body.code, None)
        codes = mfa.regenerate_recovery(db, admin)
    except mfa.MFAError as e:
        raise _err(e)
    security_log.info("mfa_recovery_regenerated admin_id=%s", admin.id)
    return {"recovery_codes": codes}


@router.post("/mfa/disable")
def mfa_disable(body: ReauthIn, request: Request, response: Response, db: Session = Depends(get_db),
                admin: Admin = Depends(get_admin_current_user)):
    # Пароль и второй фактор проверяются здесь же — это и есть повторная
    # аутентификация; отдельное окно «Подтвердите вход» было бы двойным запросом.
    if mfa.is_required(admin):
        raise HTTPException(status_code=409, detail={"code": "mfa_required_for_role",
                                                     "message": "Для вашей роли MFA обязательна"})
    _limit(request, admin)
    if not verify_password(body.password, admin.hashed_password):
        raise HTTPException(status_code=403, detail={"code": "reauth_invalid", "message": "Неверный пароль или код"})
    try:
        mfa.verify(db, admin, body.code, body.recovery_code)
    except mfa.MFAError:
        raise HTTPException(status_code=403, detail={"code": "reauth_invalid", "message": "Неверный пароль или код"})
    mfa.disable(db, admin)
    _rotate_session(request, response, db, admin, amr=("pwd",))
    security_log.warning("mfa_disabled admin_id=%s", admin.id)
    return {"ok": True}
