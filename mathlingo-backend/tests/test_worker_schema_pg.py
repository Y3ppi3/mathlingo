"""Регрессия инцидента воркера (docs/AI_CONTENT_STUDIO.md, «Воркер и миграции»).

Инцидент: новый код воркера (колонка cancel_requested из миграции e1a2b3c4d5f6)
работал на базе, где миграцию ещё не применили, — бесконечный повтор ошибки
«column ai_generation_items.cancel_requested does not exist», при этом сигнал
в Redis говорил «жив».

Сценарий на ОТДЕЛЬНОЙ временной базе PostgreSQL:
  1. схема до e1a2b3c4d5f6 (d9e4f5a6b7c8) — воспроизводим исходную ошибку;
  2. воркер не начинает обработку: диагностика с командой, ограниченное число
     проверок, код выхода 3; --once — тоже 3; БД недоступна — 2;
  3. штатное `alembic upgrade head`;
  4. задание Content Studio обрабатывается через mock-адаптер (без сети и
     платных провайдеров) до черновика; --once на пустой очереди — 0.
"""
import base64
import logging
import os
import subprocess
import sys
from pathlib import Path

import fakeredis
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.exc import ProgrammingError
from sqlalchemy.orm import sessionmaker

from tests.pg_isolated import isolated_database, requires_pg

BACKEND = Path(__file__).resolve().parents[1]
BEFORE_CANCEL = "d9e4f5a6b7c8"     # down_revision миграции e1a2b3c4d5f6
KEY = base64.b64encode(b"w" * 32).decode()


def _env(url: str, **extra) -> dict:
    env = {k: v for k, v in os.environ.items() if k not in ("TEST_DATABASE_URL",)}
    env.update({"DATABASE_URL": url, "REDIS_URL": "redis://127.0.0.1:1/0", "PYTHONPATH": str(BACKEND)}, **extra)
    return env


def _alembic(url: str, *args: str) -> None:
    r = subprocess.run([sys.executable, "-m", "alembic", *args], cwd=BACKEND, env=_env(url),
                       capture_output=True, text=True, timeout=300)
    assert r.returncode == 0, r.stderr[-800:]


def _worker(url: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-m", "app.worker", *args], cwd=BACKEND, env=_env(url),
                          capture_output=True, text=True, timeout=120)


@requires_pg
def test_worker_waits_for_schema_then_processes_after_standard_migration(monkeypatch, caplog):
    from app import worker
    from app.services import schema_state

    with isolated_database("mlwk") as url:
        _alembic(url, "upgrade", BEFORE_CANCEL)
        engine = create_engine(url)
        Session = sessionmaker(bind=engine)
        try:
            # 1. Исходная ошибка инцидента воспроизводится на старой схеме.
            with Session() as s, pytest.raises(ProgrammingError, match="cancel_requested"):
                worker.claim_next(s)

            # 2. Проверка схемы распознаёт отставание и подсказывает команду.
            st = schema_state.check(engine)
            assert st.status == "behind" and st.current == {BEFORE_CANCEL}
            assert "alembic upgrade head" in st.describe()

            # Ожидание ограничено: проверки раз в SCHEMA_RECHECK_S, сообщение в лог
            # не чаще раза в минуту, по истечении WORKER_SCHEMA_WAIT_S — код 3.
            t = {"now": 0.0}
            sleeps = []

            def fake_sleep(sec):
                sleeps.append(sec)
                t["now"] += sec
            caplog.set_level(logging.INFO, logger="mathlingo.worker")
            code = worker.wait_for_schema(engine, max_wait_s=120, sleep=fake_sleep, clock=lambda: t["now"])
            assert code == worker.EXIT_SCHEMA
            assert len(sleeps) == 120 // worker.SCHEMA_RECHECK_S          # ограниченное число повторов
            not_started = [r for r in caplog.records if "обработка не начата" in r.getMessage()]
            assert 1 <= len(not_started) <= 3                               # без потока одинаковых ошибок
            assert any("выход с кодом 3" in r.getMessage() for r in caplog.records)
            assert worker._state["state"] == "schema_mismatch" and "alembic upgrade head" in worker._state["detail"]

            # Отдельный процесс: --once и --check-schema — код 3 и понятное сообщение.
            r = _worker(url, "--once")
            assert r.returncode == worker.EXIT_SCHEMA, r.stderr[-800:]
            assert "схема БД отстаёт от кода" in r.stderr and "alembic upgrade head" in r.stderr
            assert "does not exist" not in r.stderr                         # до SQL с новой колонкой не дошло
            assert _worker(url, "--check-schema").returncode == worker.EXIT_SCHEMA

            # 3. Штатное применение миграций.
            _alembic(url, "upgrade", "head")
            assert schema_state.check(engine).ok
            assert _worker(url, "--check-schema").returncode == 0
            # Пустая здоровая очередь: --once — код 0.
            r = _worker(url, "--once")
            assert r.returncode == 0, r.stderr[-800:]
            assert "очередь пуста" in r.stderr

            # 4. Задание через API и mock-адаптер, обработка воркером.
            _process_job_with_mock_adapter(url, engine, Session, monkeypatch)
        finally:
            engine.dispose()


def _process_job_with_mock_adapter(url, engine, Session, monkeypatch):
    from app import worker
    from app.auth import hash_password
    from app.database import get_db
    from app.models import AIGenerationItem, Admin, PromptTemplate, Skill, Subject, Task
    from app.services import cache, feature_flags
    from main import app
    from tests.conftest import authorization_header

    monkeypatch.setenv("AI_SECRETS_KEYS", f"v1:{KEY}")
    monkeypatch.setenv("AI_ALLOW_MOCK_PROVIDER", "true")
    with Session() as s:
        admin = Admin(username="root", email="root@example.com", hashed_password=hash_password("x" * 12), role="superadmin")
        subject = Subject(name="Арифметика", code="arith-wk")
        s.add_all([admin, subject])
        s.flush()
        skill = Skill(subject_id=subject.id, name="Сложение", code="wk-skill")
        tpl = PromptTemplate(name="t", template_text="Задачи на сложение", task_type="single_answer")
        s.add_all([skill, tpl])
        s.commit()
        s.refresh(admin)
        ids = {"subject": subject.id, "skill": skill.id, "tpl": tpl.id}

    def override():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    prev_client = cache._client
    cache._client = fakeredis.FakeRedis(decode_responses=True)
    feature_flags.invalidate()
    app.dependency_overrides[get_db] = override
    try:
        with TestClient(app) as c:
            h = authorization_header(admin)
            conn = c.post("/admin/ai/connections", headers=h, json={"provider": "mock", "name": "mock"})
            assert conn.status_code in (200, 201), conn.text
            model = c.post("/admin/ai/models", headers=h, json={"connection_id": conn.json()["id"], "model_id": "mock-small"})
            assert model.status_code in (200, 201), model.text
            route = c.put("/admin/ai/routes/exercise_generation", headers=h,
                          json={"enabled": True, "chain": [{"model": model.json()["id"]}]})
            assert route.status_code == 200, route.text
            order = c.post("/admin/ai/orders", headers=h, json={
                "subject_id": ids["subject"], "skill_id": ids["skill"], "task_type": "single_answer", "count": 1,
                "prompt_template_id": ids["tpl"], "provider": "gateway"})
            assert order.status_code in (200, 201), order.text
            assert order.json()["status"] == "queued"

            assert worker.run_once(engine, Session) == worker.EXIT_OK
            with Session() as s:
                item = s.query(AIGenerationItem).one()
                assert item.status == "ready", (item.status, item.failure_reason)
                task = s.get(Task, item.task_id)
                assert task.status == "draft" and task.source == "ai"       # без автопубликации
            assert worker.run_once(engine, Session) == worker.EXIT_OK     # очередь пуста
            q = c.get("/admin/system/queue", headers=h).json()
            assert q["counts"]["ready"] == 1 and q["counts"]["pending"] == 0
    finally:
        app.dependency_overrides.pop(get_db, None)
        cache._client = prev_client
        feature_flags.invalidate()


def test_once_returns_nonzero_when_database_is_unreachable():
    """Без сервера PostgreSQL: порт 1 закрыт — соединение отклоняется сразу."""
    from app import worker
    r = _worker("postgresql://nobody:nothing@127.0.0.1:1/none", "--once")
    assert r.returncode == worker.EXIT_DB_UNAVAILABLE, r.stderr[-800:]
    assert "БД недоступна" in r.stderr
    assert "nothing" not in r.stdout + r.stderr                              # пароль не попадает в вывод


@requires_pg
def test_matching_revision_with_broken_queue_query_is_not_ready_until_fixed(monkeypatch):
    """Ревизия Alembic = голова, но колонку удалили в обход миграций: запрос к
    очереди падает (ProgrammingError). Воркер не должен считаться готовым, пока
    запрос не выполнится; после восстановления колонки — ready без перезапуска."""
    import fakeredis
    from sqlalchemy import text
    from app import worker
    from app.services import cache, schema_state

    with isolated_database("mlwkq") as url:
        _alembic(url, "upgrade", "head")
        engine = create_engine(url)
        Session = sessionmaker(bind=engine)
        prev = cache._client
        cache._client = fakeredis.FakeRedis(decode_responses=True)
        try:
            with engine.begin() as c:
                c.execute(text("alter table ai_generation_items drop column cancel_requested"))
            assert schema_state.check(engine).ok                     # ревизии совпадают

            r = _worker(url, "--once")                               # --once: ненулевой код
            assert r.returncode == worker.EXIT_ERROR, r.stderr[-800:]

            worker._stop = False
            worker._state.update(state="starting", detail=None)
            observed = []

            def sleep(_s):
                observed.append((worker._state["state"], worker.host_ready(worker.workers_snapshot(), worker.WORKER_ID.split(":")[0])))
                if len(observed) == 2:                                # «починили» схему
                    with engine.begin() as c:
                        c.execute(text("alter table ai_generation_items add column cancel_requested boolean not null default false"))
                if worker._state["state"] == "ready":
                    worker._stop = True

            assert worker.run_loop(engine, Session, idle=1, sleep=sleep, clock=lambda: 0.0) == worker.EXIT_OK
            assert observed[0] == ("queue_error", False) and observed[1] == ("queue_error", False)
            assert observed[-1] == ("ready", True)                   # восстановление после успешного запроса
            assert _worker(url, "--once").returncode == 0            # пустая очередь — 0
        finally:
            worker._stop = False
            worker._state.update(state="starting", detail=None)
            cache._client = prev
            engine.dispose()
