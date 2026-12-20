"""
MFA сотрудников (TOTP, RFC 6238) — docs/ADMIN_MFA.md.

* секрет — 160 бит (pyotp.random_base32), шифруется связкой AI_SECRETS_KEYS с
  отдельным AAD; без настроенного шифрования MFA включить нельзя (а не хранить
  секрет открытым текстом);
* код проверяется с окном ±1 шаг (30 с) и защитой от повторного использования:
  принятый шаг запоминается (last_step), код того же или более раннего шага
  отвергается — атомарным условным UPDATE, без гонки двух одновременных входов;
* коды восстановления: 10 штук по 10 символов, хранятся только хэши Argon2,
  каждый одноразовый (удаление хэша — условным UPDATE по прежнему списку).
"""
from __future__ import annotations

import os
import secrets
import time
from datetime import datetime
from typing import List, Optional, Tuple

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError, InvalidHashError
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.ai import secrets as secretbox
from app.models import Admin, AdminMFA

ISSUER = "MathLingo"
RECOVERY_COUNT = 10
_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"   # без похожих символов (0/o, 1/l/i)
_ph = PasswordHasher()


class MFAError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def required_roles() -> set:
    """Роли, для которых MFA обязательна (решение владельца; по умолчанию — ни для одной)."""
    return {r.strip() for r in os.getenv("ADMIN_MFA_REQUIRED_ROLES", "").split(",") if r.strip()}


def is_required(admin: Admin) -> bool:
    return admin.role in required_roles()


def available() -> bool:
    return bool(secretbox.status()["configured"])


def get(db: Session, admin_id: int) -> Optional[AdminMFA]:
    return db.query(AdminMFA).filter(AdminMFA.admin_id == admin_id).first()


def is_enabled(db: Session, admin_id: int) -> bool:
    m = get(db, admin_id)
    return bool(m and m.enabled_at)


def _aad_owner(admin_id: int) -> str:
    return f"admin_mfa:{admin_id}"


def _secret(m: AdminMFA) -> str:
    return secretbox.decrypt(m.secret_enc, _aad_owner(m.admin_id), "totp")


def begin_setup(db: Session, admin: Admin) -> Tuple[str, str]:
    """Новый секрет (привязка ещё не подтверждена). Возвращает (секрет, otpauth URI) —
    показываются один раз этому сотруднику."""
    if not available():
        raise MFAError("mfa_unavailable", "Шифрование секретов не настроено (AI_SECRETS_KEYS) — MFA недоступна")
    m = get(db, admin.id)
    if m and m.enabled_at:
        raise MFAError("mfa_already_enabled", "MFA уже включена")
    secret = pyotp.random_base32(32)
    enc = secretbox.encrypt(secret, _aad_owner(admin.id), "totp")
    if m is None:
        m = AdminMFA(admin_id=admin.id, secret_enc=enc, recovery_hashes=[])
        db.add(m)
    else:
        m.secret_enc, m.last_step, m.recovery_hashes = enc, 0, []
    db.commit()
    uri = pyotp.TOTP(secret).provisioning_uri(name=admin.email, issuer_name=ISSUER)
    return secret, uri


def _accept_code(db: Session, m: AdminMFA, code: str, now: Optional[float] = None) -> bool:
    code = (code or "").strip().replace(" ", "")
    if not (len(code) == 6 and code.isdigit()):
        return False
    totp = pyotp.TOTP(_secret(m))
    now = now if now is not None else time.time()
    step_now = int(now // totp.interval)
    for step in (step_now - 1, step_now, step_now + 1):
        if secrets.compare_digest(totp.at(step * totp.interval), code):
            res = db.execute(update(AdminMFA).where(AdminMFA.id == m.id, AdminMFA.last_step < step)
                             .values(last_step=step).execution_options(synchronize_session=False))
            db.commit()
            db.refresh(m)
            return res.rowcount == 1  # 0 — этот шаг уже использован (повтор)
    return False


def _new_recovery_codes() -> Tuple[List[str], List[str]]:
    plain = ["".join(secrets.choice(_ALPHABET) for _ in range(10)) for _ in range(RECOVERY_COUNT)]
    return [f"{c[:5]}-{c[5:]}" for c in plain], [_ph.hash(c) for c in plain]


def confirm_setup(db: Session, admin: Admin, code: str) -> List[str]:
    m = get(db, admin.id)
    if m is None or m.enabled_at:
        raise MFAError("mfa_no_pending", "Сначала начните настройку MFA")
    if not _accept_code(db, m, code):
        raise MFAError("mfa_invalid_code", "Неверный код")
    shown, hashes = _new_recovery_codes()
    m.enabled_at, m.recovery_hashes, m.recovery_generated_at = datetime.utcnow(), hashes, datetime.utcnow()
    m.recovery_version = (m.recovery_version or 0) + 1
    db.commit()
    return shown


def verify(db: Session, admin: Admin, code: Optional[str] = None, recovery_code: Optional[str] = None) -> str:
    """Проверка второго фактора. Возвращает "otp" или "recovery"; иначе MFAError."""
    m = get(db, admin.id)
    if m is None or not m.enabled_at:
        raise MFAError("mfa_not_enabled", "MFA не включена")
    if code and _accept_code(db, m, code):
        return "otp"
    if recovery_code:
        rc = recovery_code.strip().lower().replace("-", "").replace(" ", "")
        before, version = list(m.recovery_hashes or []), m.recovery_version or 0
        for h in before:
            try:
                _ph.verify(h, rc)
            except (VerificationError, InvalidHashError):
                continue
            after = [x for x in before if x != h]
            # Условный UPDATE по версии списка: два одновременных входа одним кодом не пройдут.
            res = db.execute(update(AdminMFA).where(AdminMFA.id == m.id, AdminMFA.recovery_version == version)
                             .values(recovery_hashes=after, recovery_version=version + 1)
                             .execution_options(synchronize_session=False))
            db.commit()
            db.refresh(m)
            if res.rowcount == 1:
                return "recovery"
            break
    raise MFAError("mfa_invalid_code", "Неверный код")


def regenerate_recovery(db: Session, admin: Admin) -> List[str]:
    m = get(db, admin.id)
    if m is None or not m.enabled_at:
        raise MFAError("mfa_not_enabled", "MFA не включена")
    shown, hashes = _new_recovery_codes()
    m.recovery_hashes, m.recovery_generated_at = hashes, datetime.utcnow()
    m.recovery_version = (m.recovery_version or 0) + 1
    db.commit()
    return shown


def disable(db: Session, admin: Admin) -> None:
    m = get(db, admin.id)
    if m is not None:
        db.delete(m)
        db.commit()


def status(db: Session, admin: Admin) -> dict:
    m = get(db, admin.id)
    return {"enabled": bool(m and m.enabled_at), "pending": bool(m and not m.enabled_at),
            "enabled_at": m.enabled_at if m else None,
            "recovery_remaining": len(m.recovery_hashes or []) if m and m.enabled_at else 0,
            "required": is_required(admin), "available": available()}


def reencrypt_all(db: Session) -> int:
    """Перешифровать секреты активным ключом (вызывается ротацией секретов AI)."""
    n = 0
    for m in db.query(AdminMFA).all():
        plain = _secret(m)
        new = secretbox.encrypt(plain, _aad_owner(m.admin_id), "totp")
        if new.partition(":")[0] != m.secret_enc.partition(":")[0]:
            m.secret_enc = new
            n += 1
    db.commit()
    return n
