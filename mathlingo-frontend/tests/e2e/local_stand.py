"""Локальный стенд для браузерных проверок (tests/e2e/README.md).

ТОЛЬКО ДЛЯ ЛОКАЛЬНОЙ МАШИНЫ. Поднимает бэкенд MathLingo на 127.0.0.1 с
одноразовой SQLite-базой во временном каталоге, Redis в памяти (fakeredis)
и собранным фронтендом (mathlingo-frontend/dist). Создаёт тестовые аккаунты
с известными паролями и загружает учебный пакет заданий
content_packs/sample.ndjson. Ничего не пишет в рабочие базы и не читает .env.

    cd mathlingo-frontend && npm run build
    cd ../mathlingo-backend && python ../mathlingo-frontend/tests/e2e/local_stand.py

Переменные: E2E_PORT (по умолчанию 8765), E2E_DATABASE_URL (PostgreSQL вместо
SQLite), E2E_PILOT=1 (учебный набор пилота), E2E_DB_DIR (каталог для базы;
по умолчанию новый временный каталог), E2E_DIST (другая сборка фронтенда).
"""
import os
import secrets
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
BACKEND = ROOT / "mathlingo-backend"
DIST = Path(os.environ.get("E2E_DIST") or ROOT / "mathlingo-frontend" / "dist")
PORT = int(os.environ.get("E2E_PORT", "8765"))
DB_DIR = Path(os.environ.get("E2E_DB_DIR") or tempfile.mkdtemp(prefix="mathlingo-e2e-"))

if not (DIST / "index.html").is_file():
    raise SystemExit("Нет mathlingo-frontend/dist — сначала npm run build")

# Браузерные прогоны входят десятки раз подряд с одного адреса. Только для
# этого локального стенда поднимаем лимиты частоты входа (переменные уже
# поддерживаются app/services/rate_limit.py); боевые значения не меняются, а
# сама проверка лимитов покрыта тестами бэкенда.
os.environ.setdefault("RL_LOGIN_PER_IP", "1000")
os.environ.setdefault("RL_LOGIN_PER_ACCOUNT", "1000")
os.environ.update(
    APP_ENV="production",  # те же заголовки безопасности и CSP, что в бою
    # E2E_DATABASE_URL=postgresql://… — тот же стенд на PostgreSQL (база уже
    # должна быть создана и приведена к alembic head); по умолчанию — SQLite.
    DATABASE_URL=os.environ.get("E2E_DATABASE_URL") or f"sqlite:///{DB_DIR / 'e2e.db'}",
    SECRET_KEY=secrets.token_urlsafe(48),  # одноразовый, нигде не сохраняется
    FRONTEND_DIST=str(DIST),
)
sys.path.insert(0, str(BACKEND))
os.chdir(BACKEND)

import fakeredis  # noqa: E402
from app.services import cache  # noqa: E402

cache._client = fakeredis.FakeRedis(decode_responses=True)

import main  # noqa: E402
from app.auth import hash_password  # noqa: E402
from app.database import Base, SessionLocal, engine  # noqa: E402
from app.models import Admin, ExamTask, Subject, User  # noqa: E402
from app.services.content_pack import import_pack  # noqa: E402

Base.metadata.create_all(engine)

# Схема построена из текущих моделей = голова миграций. Помечаем её так, чтобы
# «Система» и воркер (python -m app.worker сверяет ревизию) видели совместимую
# схему, а не «не инициализирована». Уже размеченную базу не трогаем.
from sqlalchemy import inspect as _inspect  # noqa: E402
if not _inspect(engine).has_table("alembic_version"):
    from alembic import command as _alembic_cmd  # noqa: E402
    from alembic.config import Config as _AlembicConfig  # noqa: E402
    _alembic_cmd.stamp(_AlembicConfig(str(BACKEND / "alembic.ini")), "head")

# Тестовые аккаунты: те же, что ожидают скрипты в tests/e2e.
USERS = [
    dict(username="alice", email="alice@example.com", password="Alice-pass-123", level="student", avatar_id=5),
    dict(username="bob", email="bob@example.com", password="Bob-pass-1234", level="school", avatar_id=None),
    dict(username="carol", email="carol@example.com", password="Carol-pass-123", level="school", avatar_id=12),
]

db = SessionLocal()
if not db.query(Admin).first():
    db.add(Admin(username="root", email="root@example.com",
                 hashed_password=hash_password("Root-pass-12345"), role="superadmin"))
    for u in USERS:
        db.add(User(username=u["username"], email=u["email"], hashed_password=hash_password(u["password"]),
                    level=u["level"], avatar_id=u["avatar_id"]))
    db.add(Subject(name="Производные", code="derivatives", order=10, is_active=True))
    db.commit()
# Учебный пилот по производным (pilot-flow.cjs); флаг остаётся выключенным.
if os.environ.get("E2E_PILOT"):
    sys.path.insert(0, str(BACKEND / "scripts"))
    import json
    import load_pilot_content as pilot_pack

    from app.services.pilot import pack_paths

    for path in pack_paths():
        pilot_pack.load(db, json.loads(path.read_text(encoding="utf-8")))
    db.commit()
if not db.query(ExamTask).first():
    print("Пакет заданий:", import_pack(db, (BACKEND / "content_packs" / "sample.ndjson").read_text(encoding="utf-8")))
db.close()

print(f"MathLingo e2e stand: http://127.0.0.1:{PORT}  (база: {DB_DIR})", flush=True)

import uvicorn  # noqa: E402

uvicorn.run(main.app, host="127.0.0.1", port=PORT, log_level="warning")
