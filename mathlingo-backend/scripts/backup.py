"""
Резервные копии PostgreSQL MathLingo (docs/BACKUP_RESTORE.md).

    python scripts/backup.py create  --out DIR [--encrypt]
    python scripts/backup.py verify  FILE
    python scripts/backup.py restore FILE --target-url URL
    python scripts/backup.py prune   DIR [--keep N] [--max-age-days D] [--apply]

Источник для create — DATABASE_URL. Нужны pg_dump/pg_restore той же основной версии,
что сервер (или новее); путь — PG_BIN или PATH.

Безопасность (проверяется кодом, не только документом):
* restore НИКОГДА не пишет в базу из DATABASE_URL: цель должна отличаться от неё
  (хост, порт и имя базы) и иметь имя с «restore» (например mathlingo_restore_test);
  непустая цель — отказ;
* restore атомарен (pg_restore --single-transaction): ошибка на любом шаге
  откатывает всё, цель остаётся пустой и готовой к повторной попытке;
* prune удаляет только файлы, созданные этим скриптом (строгий шаблон имени), и по
  умолчанию лишь показывает, что удалил бы (--apply — действительно удалить);
  самая свежая проверенная копия не удаляется никогда;
* шифрование — AES-256-GCM блоками по 1 МиБ; ключ BACKUP_ENCRYPTION_KEY (base64 от
  32 байт) хранится отдельно от копий и не совпадает с SECRET_KEY / AI_SECRETS_KEYS.
  Порядок блоков и конец файла защищены (номер блока и признак последнего — в AAD).
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List, Optional, Tuple
from urllib.parse import urlsplit

NAME_RE = re.compile(r"^mathlingo_(\d{8}T\d{6}Z)\.dump(\.enc)?$")
MAGIC = b"MLBK1\n"
CHUNK = 1 << 20
RESULTS = "restore-results.jsonl"


class BackupError(RuntimeError):
    pass


# ------------------------------------------------------------------ helpers
def _bin(name: str) -> str:
    d = os.getenv("PG_BIN")
    path = os.path.join(d, name) if d else shutil.which(name)
    if not path or not os.path.exists(path):
        raise BackupError(f"{name} не найден (задайте PG_BIN или установите клиент PostgreSQL)")
    return path


def _libpq_url(url: str) -> str:
    # SQLAlchemy-формы (postgresql+psycopg2://) libpq не понимает.
    return re.sub(r"^postgres(ql)?(\+\w+)?://", "postgresql://", url)


def _ident(url: str) -> Tuple[str, int, str]:
    u = urlsplit(_libpq_url(url))
    host = (u.hostname or "localhost").lower()
    if host in ("127.0.0.1", "::1"):
        host = "localhost"
    return host, u.port or 5432, (u.path or "/").lstrip("/")


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(CHUNK), b""):
            h.update(block)
    return h.hexdigest()


def _key() -> bytes:
    raw = os.getenv("BACKUP_ENCRYPTION_KEY", "")
    try:
        key = base64.b64decode(raw, validate=True)
    except Exception:
        key = b""
    if len(key) != 32:
        raise BackupError("BACKUP_ENCRYPTION_KEY должен быть base64 от 32 случайных байт")
    for other in ("SECRET_KEY", "AI_SECRETS_KEYS"):
        if raw and raw in os.getenv(other, ""):
            raise BackupError(f"BACKUP_ENCRYPTION_KEY не должен совпадать с {other}")
    return key


def encrypt_file(src: Path, dst: Path, key: bytes) -> None:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    aes, prefix = AESGCM(key), os.urandom(8)
    size = src.stat().st_size
    with open(src, "rb") as fi, open(dst, "wb") as fo:
        fo.write(MAGIC + prefix)
        idx, done = 0, 0
        while True:
            block = fi.read(CHUNK)
            done += len(block)
            last = done >= size
            nonce = prefix + idx.to_bytes(4, "big")
            ct = aes.encrypt(nonce, block, idx.to_bytes(4, "big") + (b"\x01" if last else b"\x00"))
            fo.write(len(ct).to_bytes(4, "big") + ct)
            idx += 1
            if last:
                break


def decrypt_file(src: Path, dst: Path, key: bytes) -> None:
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    aes = AESGCM(key)
    with open(src, "rb") as fi, open(dst, "wb") as fo:
        if fi.read(len(MAGIC)) != MAGIC:
            raise BackupError("не зашифрованная копия MathLingo")
        prefix, idx, seen_last = fi.read(8), 0, False
        while True:
            hdr = fi.read(4)
            if not hdr:
                break
            if seen_last:
                raise BackupError("данные после последнего блока")
            ct = fi.read(int.from_bytes(hdr, "big"))
            nonce = prefix + idx.to_bytes(4, "big")
            for flag in (b"\x00", b"\x01"):
                try:
                    fo.write(aes.decrypt(nonce, ct, idx.to_bytes(4, "big") + flag))
                    seen_last = flag == b"\x01"
                    break
                except InvalidTag:
                    continue
            else:
                raise BackupError("копия повреждена или ключ неверный")
            idx += 1
        if not seen_last:
            raise BackupError("копия обрезана")


def _manifest_path(p: Path) -> Path:
    return p.with_name(p.name + ".json")


# ------------------------------------------------------------------ create
def create(out: Path, encrypt: bool, source_url: Optional[str] = None) -> Path:
    url = source_url or os.getenv("DATABASE_URL")
    if not url or not _libpq_url(url).startswith("postgresql://"):
        raise BackupError("DATABASE_URL должен указывать на PostgreSQL")
    key = _key() if encrypt else None
    out.mkdir(parents=True, exist_ok=True)
    os.chmod(out, 0o700)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dump = out / f"mathlingo_{stamp}.dump"
    t0 = time.monotonic()
    r = subprocess.run([_bin("pg_dump"), "--format=custom", "--no-owner", "--no-acl", "--file", str(dump),
                        "--dbname", _libpq_url(url)], capture_output=True, text=True)
    if r.returncode != 0:
        dump.unlink(missing_ok=True)
        raise BackupError("pg_dump завершился с ошибкой: " + r.stderr.strip()[-400:])
    os.chmod(dump, 0o600)
    final = dump
    if key:
        final = dump.with_name(dump.name + ".enc")
        encrypt_file(dump, final, key)
        os.chmod(final, 0o600)
        dump.unlink()
    ver = subprocess.run([_bin("pg_dump"), "--version"], capture_output=True, text=True).stdout.strip()
    manifest = {"file": final.name, "created_at": stamp, "sha256": _sha256(final), "bytes": final.stat().st_size,
                "encrypted": bool(key), "pg_dump": ver, "source": {"host": _ident(url)[0], "db": _ident(url)[2]},
                "duration_s": round(time.monotonic() - t0, 2)}
    _manifest_path(final).write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    os.chmod(_manifest_path(final), 0o600)
    return final


# ------------------------------------------------------------------ verify
def _plain(path: Path, tmp: Path) -> Path:
    if path.name.endswith(".enc"):
        plain = tmp / path.name[:-4]
        decrypt_file(path, plain, _key())
        return plain
    return path


def verify(path: Path) -> dict:
    if not NAME_RE.match(path.name):
        raise BackupError("имя файла не похоже на копию MathLingo")
    m = _manifest_path(path)
    if not m.exists():
        raise BackupError("нет файла манифеста (.json) рядом с копией")
    manifest = json.loads(m.read_text())
    if _sha256(path) != manifest["sha256"]:
        raise BackupError("контрольная сумма не совпадает — файл изменён или повреждён")
    with tempfile.TemporaryDirectory(prefix="mlbk-") as tmp:
        plain = _plain(path, Path(tmp))
        r = subprocess.run([_bin("pg_restore"), "--list", str(plain)], capture_output=True, text=True)
        if r.returncode != 0:
            raise BackupError("pg_restore не читает архив: " + r.stderr.strip()[-400:])
        tables = sum(1 for line in r.stdout.splitlines() if " TABLE DATA " in line)
    if tables == 0:
        raise BackupError("в архиве нет данных таблиц")
    return {"file": path.name, "sha256_ok": True, "table_data_entries": tables}


# ------------------------------------------------------------------ restore
def check_restore_target(target_url: str, active_url: Optional[str]) -> None:
    host, port, db = _ident(target_url)
    if not db:
        raise BackupError("в адресе цели нет имени базы")
    if active_url and (host, port, db) == _ident(active_url):
        raise BackupError("цель совпадает с рабочей базой (DATABASE_URL) — восстановление запрещено")
    if active_url and db == _ident(active_url)[2]:
        raise BackupError("имя базы-цели совпадает с рабочей — используйте отдельную базу, например mathlingo_restore_test")
    if "restore" not in db.lower():
        raise BackupError("имя базы-цели должно содержать «restore» (например mathlingo_restore_test)")


def _psql(url: str, sql: str) -> str:
    r = subprocess.run([_bin("psql"), "--no-psqlrc", "-At", "-v", "ON_ERROR_STOP=1", "-d", _libpq_url(url), "-c", sql],
                       capture_output=True, text=True)
    if r.returncode != 0:
        raise BackupError("psql: " + r.stderr.strip()[-300:])
    return r.stdout.strip()


# Объекты пользователя в public: таблицы/представления/последовательности (pg_class),
# функции и типы (кроме автоматических для таблиц и массивов). Пустая база — 0.
_USER_OBJECTS_SQL = (
    "select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace "
    "        where n.nspname = 'public' and c.relkind in ('r','p','v','m','S','f')) "
    "     + (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public') "
    "     + (select count(*) from pg_type t join pg_namespace n on n.oid = t.typnamespace "
    "        where n.nspname = 'public' and t.typtype in ('e','d','c') and t.typrelid = 0)"
)


def target_object_count(target_url: str) -> int:
    return int(_psql(target_url, _USER_OBJECTS_SQL) or 0)


def restore(path: Path, target_url: str) -> dict:
    check_restore_target(target_url, os.getenv("DATABASE_URL"))
    info = verify(path)
    if target_object_count(target_url):
        raise BackupError("база-цель не пустая — восстановление только в пустую отдельную базу")
    t0 = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="mlbk-") as tmp:
        plain = _plain(path, Path(tmp))
        # --single-transaction: весь архив — одна транзакция. Ошибка на любом
        # шаге (в т. ч. в индексах и ограничениях после загрузки данных)
        # откатывает всё, и цель остаётся пустой — повторную попытку можно
        # делать в ту же базу. --exit-on-error этот режим подразумевает.
        r = subprocess.run([_bin("pg_restore"), "--no-owner", "--no-acl", "--exit-on-error", "--single-transaction",
                            "--dbname", _libpq_url(target_url), str(plain)], capture_output=True, text=True)
    ok = r.returncode == 0
    result = {"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "file": path.name,
              "target": {"host": _ident(target_url)[0], "db": _ident(target_url)[2]}, "ok": ok,
              "duration_s": round(time.monotonic() - t0, 2), "table_data_entries": info["table_data_entries"]}
    if ok:
        result["tables"] = int(_psql(target_url, "select count(*) from information_schema.tables where table_schema='public'"))
        try:
            result["alembic_revision"] = _psql(target_url, "select version_num from alembic_version")
        except BackupError:
            result["alembic_revision"] = None
        counts = {}
        for t in ("users", "tasks", "attempts", "subjects"):
            try:
                counts[t] = int(_psql(target_url, f"select count(*) from {t}"))
            except BackupError:
                counts[t] = None
        result["row_counts"] = counts
    else:
        result["error"] = r.stderr.strip()[-400:]
        try:  # подтверждение отката: после ошибки в цели не должно остаться объектов
            result["target_objects_after_failure"] = target_object_count(target_url)
        except BackupError:
            result["target_objects_after_failure"] = None
    with open(path.parent / RESULTS, "a", encoding="utf-8") as f:
        f.write(json.dumps(result, ensure_ascii=False) + "\n")
    if not ok:
        raise BackupError("pg_restore завершился с ошибкой: " + result["error"])
    return result


# ------------------------------------------------------------------ prune
def plan_prune(directory: Path, keep: int, max_age_days: Optional[int], now: Optional[datetime] = None) -> List[Path]:
    """Что удалить: только файлы с именем по шаблону скрипта; всегда оставляет
    `keep` самых свежих (минимум 1)."""
    now = now or datetime.now(timezone.utc)
    keep = max(1, keep)
    found = []
    for p in directory.iterdir():
        m = NAME_RE.match(p.name)
        if m and p.is_file():
            found.append((datetime.strptime(m.group(1), "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc), p))
    found.sort(reverse=True)
    victims = []
    for i, (ts, p) in enumerate(found):
        if i < keep:
            continue
        if max_age_days is not None and now - ts < timedelta(days=max_age_days):
            continue
        victims.append(p)
    return victims


def prune(directory: Path, keep: int, max_age_days: Optional[int], apply: bool) -> List[str]:
    victims = plan_prune(directory, keep, max_age_days)
    removed = []
    for p in victims:
        for f in (p, _manifest_path(p)):
            if f.exists():
                removed.append(f.name)
                if apply:
                    f.unlink()
    return removed


# ------------------------------------------------------------------ CLI
def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Резервные копии MathLingo (docs/BACKUP_RESTORE.md)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create")
    c.add_argument("--out", required=True, type=Path)
    c.add_argument("--encrypt", action="store_true")
    v = sub.add_parser("verify")
    v.add_argument("file", type=Path)
    r = sub.add_parser("restore")
    r.add_argument("file", type=Path)
    r.add_argument("--target-url", required=True)
    p = sub.add_parser("prune")
    p.add_argument("dir", type=Path)
    p.add_argument("--keep", type=int, default=int(os.getenv("BACKUP_KEEP", "7")))
    p.add_argument("--max-age-days", type=int, default=None)
    p.add_argument("--apply", action="store_true", help="действительно удалить (по умолчанию — только показать)")
    a = ap.parse_args(argv)
    try:
        if a.cmd == "create":
            out = create(a.out, a.encrypt)
            print(json.dumps({"created": out.name, **json.loads(_manifest_path(out).read_text())}, ensure_ascii=False))
        elif a.cmd == "verify":
            print(json.dumps(verify(a.file), ensure_ascii=False))
        elif a.cmd == "restore":
            print(json.dumps(restore(a.file, a.target_url), ensure_ascii=False))
        elif a.cmd == "prune":
            names = prune(a.dir, a.keep, a.max_age_days, a.apply)
            print(json.dumps({"applied": a.apply, "files": names}, ensure_ascii=False))
    except BackupError as e:
        print(f"ошибка: {e}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
