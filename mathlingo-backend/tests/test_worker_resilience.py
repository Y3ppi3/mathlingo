"""Воркер: восстановление после временной недоступности БД, повторная проверка
схемы при ошибке SQL, «жив» ≠ «готов» (docs/AI_CONTENT_STUDIO.md)."""
import logging
import pytest
from sqlalchemy.exc import OperationalError, ProgrammingError

from app import worker
from app.services import schema_state
from tests.conftest import authorization_header

OK = schema_state.SchemaState("ok", frozenset({"h"}), frozenset({"h"}))
BEHIND = schema_state.SchemaState("behind", frozenset({"old"}), frozenset({"h"}))


def _op_error():
    return OperationalError("select 1", {}, Exception("connection refused"))


class Clock:
    def __init__(self):
        self.now, self.sleeps = 0.0, []

    def sleep(self, s):
        self.sleeps.append(s)
        self.now += s

    def __call__(self):
        return self.now


@pytest.fixture(autouse=True)
def _reset():
    import fakeredis
    from app.services import cache
    prev = cache._client
    if prev is None:  # вне фикстуры client сигнал «жив» шёл бы в настоящий Redis
        cache._client = fakeredis.FakeRedis(decode_responses=True)
    worker._stop = False
    worker._state.update(state="starting", detail=None)
    yield
    worker._stop = False
    worker._state.update(state="starting", detail=None)
    if prev is None:
        cache._client = None


def test_db_outage_waits_with_backoff_and_recovers(monkeypatch, caplog):
    results = [_op_error()] * 7 + [OK]

    def check(_engine):
        r = results.pop(0)
        if isinstance(r, Exception):
            raise r
        return r
    monkeypatch.setattr(schema_state, "check", check)
    clock = Clock()
    caplog.set_level(logging.INFO, logger="mathlingo.worker")
    assert worker.wait_for_schema(object(), sleep=clock.sleep, clock=clock) == worker.EXIT_OK
    assert clock.sleeps == [1, 2, 4, 8, 16, 30, 30]          # нарастающая пауза с потолком
    warnings = [r for r in caplog.records if "БД недоступна" in r.getMessage()]
    assert 1 <= len(warnings) <= 3                            # не на каждой попытке
    assert any("соединение с БД восстановлено" in r.getMessage() for r in caplog.records)
    # Совпадение ревизии — ещё не готовность: ready только после запроса к очереди.
    assert worker._state["state"] == "starting"


def test_once_reports_db_unavailable_and_schema_codes(monkeypatch):
    monkeypatch.setattr(schema_state, "check", lambda _e: (_ for _ in ()).throw(_op_error()))
    assert worker.wait_for_schema(object(), once=True) == worker.EXIT_DB_UNAVAILABLE
    monkeypatch.setattr(schema_state, "check", lambda _e: BEHIND)
    assert worker.wait_for_schema(object(), once=True) == worker.EXIT_SCHEMA
    assert worker._state["state"] == "schema_mismatch"


def test_loop_survives_db_outage_and_rechecks_schema_on_sql_error(monkeypatch):
    monkeypatch.setattr(schema_state, "check", lambda _e: OK)
    checks = {"n": 0}
    real_wait = worker.wait_for_schema

    def counting_wait(*a, **kw):
        checks["n"] += 1
        return real_wait(*a, **kw)
    monkeypatch.setattr(worker, "wait_for_schema", counting_wait)
    seq = [_op_error(), _op_error(), "work", ProgrammingError("select", {}, Exception("column x does not exist")), "work", "idle"]
    states = []

    def fake_process(db, gateway=None):
        states.append(worker._state["state"])
        step = seq.pop(0)
        if isinstance(step, Exception):
            raise step
        worker._set_state("ready")  # как настоящий process_once после успешного claim_next
        if not seq:
            worker._stop = True
        return step == "work"

    class Sess:
        def __enter__(self): return self
        def __exit__(self, *a): return False
    monkeypatch.setattr(worker, "process_once", fake_process)
    clock = Clock()
    assert worker.run_loop(object(), Sess, idle=3, sleep=clock.sleep, clock=clock) == worker.EXIT_OK
    assert checks["n"] == 2                                  # старт + повторная проверка после ошибки SQL
    assert states[1] == "db_unavailable" and worker._state["state"] == "ready"
    assert clock.sleeps[:2] == [1, 2]                        # пауза при сбое БД, без быстрого цикла


def test_loop_exits_when_schema_changes_under_running_worker(monkeypatch):
    checks = [OK, BEHIND]
    monkeypatch.setattr(schema_state, "check", lambda _e: checks.pop(0) if len(checks) > 1 else checks[0])
    monkeypatch.setattr(worker, "process_once",
                        lambda db, gateway=None: (_ for _ in ()).throw(ProgrammingError("select", {}, Exception("no column"))))

    class Sess:
        def __enter__(self): return self
        def __exit__(self, *a): return False
    clock = Clock()
    monkeypatch.setenv("WORKER_SCHEMA_WAIT_S", "30")
    assert worker.run_loop(object(), Sess, sleep=clock.sleep, clock=clock) == worker.EXIT_SCHEMA
    assert clock.now >= 30 and len(clock.sleeps) <= 5        # ограниченное ожидание, а не вечный повтор


def test_signal_without_state_from_old_version_is_not_ready():
    """Процесс, запущенный до исправления, пишет сигнал без state — он «жив», но
    о готовности не сообщает (как в инциденте): не готов, пока не перезапущен."""
    import json
    import time as _t
    from app.services import cache
    cache.get_client().hset(worker.WORKERS_KEY, "oldhost:1:abc",
                            json.dumps({"ts": _t.time(), "started_at": _t.time(), "processed": 0, "failed": 0}))
    w = next(w for w in worker.workers_snapshot() if w["id"] == "oldhost:1:abc")
    assert w["state"] == "unknown"
    assert not worker.host_ready(worker.workers_snapshot(), "oldhost")


def test_health_requires_ready_state_not_just_heartbeat():
    snap = [{"id": "host-a:1:x", "state": "schema_mismatch"}, {"id": "host-b:2:y", "state": "ready"}]
    assert not worker.host_ready(snap, "host-a")
    assert worker.host_ready(snap, "host-b")
    assert not worker.host_ready([], "host-a")


def test_system_queue_alerts_when_live_worker_is_not_ready(client, db, admin, monkeypatch):
    from app.models import AIGenerationItem, AIGenerationOrder, PromptTemplate, Skill, Subject
    subject = Subject(name="S", code="s-q")
    db.add(subject)
    db.flush()
    skill = Skill(subject_id=subject.id, name="k", code="k-q")
    tpl = PromptTemplate(name="t", template_text="x", task_type="single_answer")
    db.add_all([skill, tpl])
    db.flush()
    order = AIGenerationOrder(subject_id=subject.id, skill_id=skill.id, task_type="single_answer", count=1,
                              prompt_template_id=tpl.id, provider="gateway", status="queued")
    db.add(order)
    db.flush()
    db.add(AIGenerationItem(order_id=order.id, index_in_order=0, status="pending"))
    db.commit()
    worker._state.update(state="schema_mismatch", detail="схема БД отстаёт от кода")
    worker._heartbeat()
    q = client.get("/admin/system/queue", headers=authorization_header(admin)).json()
    me = next(w for w in q["workers"] if w["id"] == worker.WORKER_ID)
    assert me["state"] == "schema_mismatch" and "отстаёт" in me["detail"]
    assert q["workers_ready"] == 0 and q["attention"] is True
    chk = next(c for c in client.get("/admin/system", headers=authorization_header(admin)).json()["checks"]
               if c["name"] == "content_worker")
    assert chk["status"] == "degraded" and "schema_mismatch" in chk["detail"]
    worker._state.update(state="ready", detail=None)
    worker._heartbeat()
    q = client.get("/admin/system/queue", headers=authorization_header(admin)).json()
    assert q["workers_ready"] >= 1 and q["attention"] is False
    chk = next(c for c in client.get("/admin/system", headers=authorization_header(admin)).json()["checks"]
               if c["name"] == "content_worker")
    assert chk["status"] == "ok" and "готовы" in chk["detail"]


def test_revision_match_is_not_ready_until_queue_query_succeeds(monkeypatch):
    """Регрессия: ProgrammingError при совпадающей ревизии Alembic не даёт ready;
    ready появляется только после успешного запроса к очереди (даже пустой)."""
    monkeypatch.setattr(schema_state, "check", lambda _e: OK)
    seen = []
    outcomes = [ProgrammingError("select", {}, Exception("column x does not exist"))] * 2 + ["idle"]

    def fake_claim(db, now=None):
        seen.append(worker._state["state"])
        o = outcomes.pop(0)
        if isinstance(o, Exception):
            raise o
        return None                                          # очередь пуста — это успех

    monkeypatch.setattr(worker, "claim_next", fake_claim)

    class Sess:
        def __enter__(self): return self
        def __exit__(self, *a): return False
    states_on_sleep = []

    def sleep(s):
        states_on_sleep.append((worker._state["state"], worker._state["detail"] or ""))
        if not outcomes:
            worker._stop = True
    assert worker.run_loop(object(), Sess, idle=3, sleep=sleep, clock=Clock()) == worker.EXIT_OK
    assert seen == ["starting", "queue_error", "queue_error"]  # до первого успеха ни разу не ready
    assert [st for st, _ in states_on_sleep[:2]] == ["queue_error", "queue_error"]
    assert "ревизия Alembic совпадает" in states_on_sleep[0][1]
    assert worker._state["state"] == "ready"                 # восстановление после успешного запроса
    assert not worker.host_ready([{"id": "h:1", "state": "queue_error"}], "h")


def test_queue_error_detail_has_no_sql_or_data():
    e = ProgrammingError("SELECT secret_column FROM t WHERE email='a@b.c'", {}, Exception("boom a@b.c"))
    d = worker._queue_error_detail(e, revision_ok=True)
    assert "a@b.c" not in d and "SELECT" not in d and "ProgrammingError" in d
