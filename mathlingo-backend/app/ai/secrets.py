"""
Шифрование секретов AI-подключений (API-ключи, OAuth client secret).

* AES-256-GCM (аутентифицированное шифрование) из библиотеки `cryptography`.
* Ключи шифрования — только из окружения, отдельно от БД и не SECRET_KEY:
      AI_SECRETS_KEYS="v2:<base64 32 байта>,v1:<base64 32 байта>"
      AI_SECRETS_ACTIVE_KEY=v2      (по умолчанию — первый в списке)
  Новый ключ: python -m app.ai.secrets genkey
* Шифртекст хранится как "<версия>:<base64(nonce|ciphertext)>"; версия
  нужна для ротации: старые записи расшифровываются старым ключом, новые
  пишутся активным, `rotate` перешифровывает всё активным.
* AAD = "<uid подключения>:<имя поля>": шифртекст нельзя перенести в чужое
  подключение или поле — расшифровка не пройдёт.
* Ключ не настроен → SecretsUnavailable. Сохранять секреты в открытом виде
  код не умеет вообще.
"""
from __future__ import annotations

import base64
import os
import secrets as _stdsecrets
import sys
from typing import Dict, Optional, Tuple

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.ai.redact import register_secret


class SecretsUnavailable(Exception):
    """Ключ шифрования не настроен или неверен — секрет сохранить/прочитать нельзя."""


def _parse_keys(raw: str) -> Dict[str, bytes]:
    keys: Dict[str, bytes] = {}
    for part in (raw or "").split(","):
        part = part.strip()
        if not part:
            continue
        version, sep, b64 = part.partition(":")
        if not sep or not version.isalnum():
            raise SecretsUnavailable("AI_SECRETS_KEYS: ожидается формат v1:<base64>,v2:<base64>")
        try:
            key = base64.b64decode(b64, validate=True)
        except Exception:
            raise SecretsUnavailable(f"AI_SECRETS_KEYS: ключ {version} — не base64")
        if len(key) != 32:
            raise SecretsUnavailable(f"AI_SECRETS_KEYS: ключ {version} должен быть 32 байта")
        keys[version] = key
    return keys


def _keyring() -> Tuple[Dict[str, bytes], Optional[str]]:
    keys = _parse_keys(os.getenv("AI_SECRETS_KEYS", ""))
    if not keys:
        return {}, None
    active = os.getenv("AI_SECRETS_ACTIVE_KEY", "").strip() or next(iter(keys))
    if active not in keys:
        raise SecretsUnavailable("AI_SECRETS_ACTIVE_KEY указывает на отсутствующий ключ")
    return keys, active


def status() -> dict:
    """Для админки: настроено ли шифрование и какая версия активна (без самих ключей)."""
    try:
        keys, active = _keyring()
    except SecretsUnavailable as e:
        return {"configured": False, "error": str(e), "active_version": None, "versions": []}
    return {"configured": bool(keys), "error": None, "active_version": active, "versions": sorted(keys)}


def _aad(owner_uid: str, field: str) -> bytes:
    return f"{owner_uid}:{field}".encode()


def encrypt(plaintext: str, owner_uid: str, field: str) -> str:
    keys, active = _keyring()
    if not active:
        raise SecretsUnavailable("Шифрование секретов не настроено (AI_SECRETS_KEYS)")
    nonce = os.urandom(12)
    ct = AESGCM(keys[active]).encrypt(nonce, plaintext.encode(), _aad(owner_uid, field))
    return f"{active}:{base64.b64encode(nonce + ct).decode()}"


def key_version(token: str) -> Optional[str]:
    return token.partition(":")[0] if token and ":" in token else None


def decrypt(token: str, owner_uid: str, field: str) -> str:
    keys, _ = _keyring()
    version, _, b64 = (token or "").partition(":")
    key = keys.get(version)
    if key is None:
        raise SecretsUnavailable(f"Нет ключа шифрования версии {version or '?'}")
    try:
        blob = base64.b64decode(b64)
        value = AESGCM(key).decrypt(blob[:12], blob[12:], _aad(owner_uid, field)).decode()
    except Exception:
        raise SecretsUnavailable("Секрет не расшифровывается: неверный ключ или повреждённые данные")
    register_secret(value)
    return value


def needs_rotation(token: str) -> bool:
    _, active = _keyring()
    return bool(token) and key_version(token) != active


def mask(value: str) -> str:
    """Для ответа сразу после сохранения: только последние 4 символа."""
    return f"…{value[-4:]}" if value and len(value) >= 8 else "…"


def generate_key() -> str:
    return base64.b64encode(_stdsecrets.token_bytes(32)).decode()


if __name__ == "__main__":  # pragma: no cover
    if sys.argv[1:] == ["genkey"]:
        print(generate_key())
    else:
        print("usage: python -m app.ai.secrets genkey")
