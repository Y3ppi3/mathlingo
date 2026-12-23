"""Content Studio: заказ через шлюз в фоновой очереди, воркер, идемпотентность, проверки."""
import base64
import json
import threading
from datetime import datetime, timedelta

import httpx
import pytest
from sqlalchemy.orm import sessionmaker

from app import worker
from app.ai.gateway import Gateway
from app.models import AIGenerationItem, AIGenerationOrder, PromptTemplate, Skill, Task
from tests.conftest import authorization_header

KEY = base64.b64encode(b"c" * 32).decode()


def _draft(content="<p>Найдите 12 · 3</p>", answer="36", expr="12*3"):
    return {"title": "Умножение", "content": content, "answer_type": "single_answer",
            "options": None, "correct_answer": answer, "check_expression": expr}


@pytest.fixture
def studio(client, admin, db, subject, monkeypatch):
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v1:{KEY}")
    from app.ai import breaker
    breaker._local.clear()
    h = authorization_header(admin)
    conn = client.post("/admin/ai/connections", headers=h,
                       json={"provider": "openai", "name": "o", "secrets": {"api_key": "sk-test-studio-00000"}}).json()  # gitleaks:allow
    model = client.post("/admin/ai/models", headers=h, json={"connection_id": conn["id"], "model_id": "gpt-x"}).json()
    client.put("/admin/ai/routes/exercise_generation", headers=h, json={"enabled": True, "chain": [{"model": model["id"]}]})
    skill = Skill(subject_id=subject.id, name="Умножение", code="cs-skill")
    tpl = PromptTemplate(name="t", template_text="Задачи на умножение", task_type="single_answer")
    db.add_all([skill, tpl])
    db.commit()
    drafts = []
    seen = {}

    def handler(r):
        body = json.loads(r.content)
        seen["body"] = body
        d = drafts.pop(0) if drafts else _draft()
        content = d if isinstance(d, str) else json.dumps(d, ensure_ascii=False)
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}],
                                         "usage": {"prompt_tokens": 50, "completion_tokens": 40}})

    gw = Gateway(transport=httpx.MockTransport(handler), resolver=lambda h_, p: ["93.184.216.34"], sleep=lambda s: None)
    order_body = {"subject_id": subject.id, "skill_id": skill.id, "task_type": "single_answer", "count": 2,
                  "prompt_template_id": tpl.id, "provider": "gateway"}
    return h, gw, drafts, order_body, seen


def _drain(db, gw):
    n = 0
    while worker.process_once(db, gw):
        n += 1
    return n


def test_gateway_order_is_queued_then_processed_by_worker(client, db, studio):
    h, gw, drafts, body, seen = studio
    drafts += [_draft(), _draft(content="<p>Найдите 7 · 8</p>", answer="55", expr="7*8")]
    r = client.post("/admin/ai/orders", headers=h, json=body).json()
    assert r["status"] == "queued" and r["provider"] == "gateway"
    assert [i["status"] for i in r["items"]] == ["pending", "pending"]
    assert _drain(db, gw) == 2
    detail = client.get(f"/admin/ai/orders/{r['id']}", headers=h).json()
    assert detail["status"] == "completed" and detail["finished_at"]
    ok, bad = detail["items"]
    assert ok["status"] == "ready" and ok["deterministic_check_result"]["math"]["passed"]
    assert ok["generation_meta"]["input_tokens"] == 50 and "prompt" not in json.dumps(ok["generation_meta"])
    assert bad["status"] == "failed_answer_check" and "56" in bad["failure_reason"]
    task = db.get(Task, ok["task_id"])
    assert task.status == "draft" and task.source == "ai"  # без автопубликации
    # Системный промпт из реестра + правила; ответ задачи модели не нужен.
    assert "Умножение" in json.dumps(seen["body"], ensure_ascii=False)


def test_duplicate_and_bad_json_and_untrusted_fields(client, db, studio):
    h, gw, drafts, body, _ = studio
    drafts += [_draft(), _draft(), "это не json", {**_draft(content="<script>x</script><p>Найдите 2·2</p>", answer="4",
                                                            expr="2*2"), "evil_field": "drop"}]
    client.post("/admin/ai/orders", headers=h, json={**body, "count": 4})
    _drain(db, gw)
    items = db.query(AIGenerationItem).order_by(AIGenerationItem.index_in_order).all()
    assert [i.status for i in items] == ["ready", "failed_duplicate", "failed_generation", "ready"]
    assert "<script>" not in items[3].draft_json["content"] and "evil_field" not in items[3].draft_json



def test_math_check_rejects_wrong_answer(client, db, studio):
    """check_expression модели не совпал с её же ответом → failed_answer_check, черновика нет."""
    from app.models import Task
    h, gw, drafts, body, _ = studio
    drafts += [_draft(content="<p>Найдите 7 · 8</p>", answer="54", expr="7*8")]
    client.post("/admin/ai/orders", headers=h, json={**body, "count": 1})
    _drain(db, gw)
    item = db.query(AIGenerationItem).one()
    assert item.status == "failed_answer_check" and item.task_id is None
    assert db.query(Task).filter(Task.source == "ai").count() == 0

def test_idempotency_key_prevents_double_order_and_double_quota(client, db, studio, content_manager_admin):
    h, gw, drafts, body, _ = studio
    b = {**body, "idempotency_key": "order-key-0001"}
    a1 = client.post("/admin/ai/orders", headers=h, json=b).json()
    a2 = client.post("/admin/ai/orders", headers=h, json=b).json()
    assert a1["id"] == a2["id"] and db.query(AIGenerationOrder).count() == 1
    assert client.get("/admin/ai/quota", headers=h).json()["used"] == 2
    other = client.post("/admin/ai/orders", headers=authorization_header(content_manager_admin), json=b)
    assert other.status_code == 409


def test_claim_is_exclusive_and_expired_lease_is_recovered(client, db, studio):
    h, gw, drafts, body, _ = studio
    client.post("/admin/ai/orders", headers=h, json={**body, "count": 1})
    Session = sessionmaker(bind=db.get_bind())
    s1, s2 = Session(), Session()
    first = worker.claim_next(s1)
    assert first is not None and worker.claim_next(s2) is None  # второй воркер не берёт то же задание
    # Воркер «упал»: аренда истекла — задание снова доступно.
    s1.query(AIGenerationItem).update({"locked_until": datetime.utcnow() - timedelta(seconds=1)})
    s1.commit()
    again = worker.claim_next(s2)
    assert again is not None and again.id == first.id and again.attempts == 2
    s1.close(), s2.close()


def test_attempts_exhausted_marks_failed(client, db, studio):
    h, gw, drafts, body, _ = studio
    client.post("/admin/ai/orders", headers=h, json={**body, "count": 1})
    db.query(AIGenerationItem).update({"attempts": AIGenerationItem.MAX_ATTEMPTS})
    db.commit()
    worker.process_once(db, gw)
    item = db.query(AIGenerationItem).one()
    assert item.status == "failed_generation" and item.task_id is None


def test_retry_failed_item_and_no_retry_for_ready(client, db, studio):
    h, gw, drafts, body, _ = studio
    drafts += ["не json", _draft()]
    o = client.post("/admin/ai/orders", headers=h, json={**body, "count": 1}).json()
    _drain(db, gw)
    item = db.query(AIGenerationItem).one()
    assert item.status == "failed_generation"
    r = client.post(f"/admin/ai/orders/{o['id']}/items/{item.id}/retry", headers=h).json()
    assert r["status"] == "processing" and r["items"][0]["status"] == "pending"
    _drain(db, gw)
    db.refresh(item)
    assert item.status == "ready"
    assert client.post(f"/admin/ai/orders/{o['id']}/items/{item.id}/retry", headers=h).status_code == 409


def test_gateway_order_respects_ai_content_flag(client, db, studio):
    h, gw, drafts, body, _ = studio
    client.put("/admin/feature-flags/ai_content", headers=h, json={"enabled": False})
    assert client.post("/admin/ai/orders", headers=h, json=body).status_code == 404


def test_gateway_unavailable_fails_item_without_secret_leak(client, db, studio):
    h, _, drafts, body, _ = studio

    def handler(r):
        return httpx.Response(401, json={"error": {"message": "bad key sk-test-studio-00000"}})  # gitleaks:allow
    gw = Gateway(transport=httpx.MockTransport(handler), resolver=lambda h_, p: ["93.184.216.34"], sleep=lambda s: None)
    client.post("/admin/ai/orders", headers=h, json={**body, "count": 1})
    worker.process_once(db, gw)
    item = db.query(AIGenerationItem).one()
    assert item.status == "failed_generation" and "sk-test-studio" not in (item.failure_reason or "")


def test_sync_order_marked_failed_on_unexpected_error(client, db, subject, monkeypatch):
    """D3: неожиданная ошибка стадии — заказ failed, а не вечный processing."""
    from app.services import ai_pipeline
    from tests.test_ai_pipeline import _make_order, _make_skill_row

    order = _make_order(db, subject, _make_skill_row(db, subject), count=2)

    def boom(*a, **k):
        raise RuntimeError("db exploded")
    monkeypatch.setattr(ai_pipeline, "process_item", boom)
    out = ai_pipeline.process_order(db, order)
    assert out.status == "failed"
    assert all(i.status == "failed_generation" for i in out.items)


def test_quota_consume_is_atomic(client, db, admin):
    """D10: два списания не превышают лимит при параллельном доступе."""
    from concurrent.futures import ThreadPoolExecutor
    from app.services import ai_quota
    ai_quota.set_limit(db, admin.id, 5)
    Session = sessionmaker(bind=db.get_bind())

    def take(_):
        s = Session()
        try:
            ai_quota.check_and_consume(s, admin.id, 1)
            return True
        except ValueError:
            return False
        finally:
            s.close()
    if db.get_bind().dialect.name == "sqlite":  # одно соединение в памяти — последовательно
        ok = sum(take(i) for i in range(12))
    else:  # PostgreSQL — по-настоящему параллельно
        with ThreadPoolExecutor(max_workers=4) as pool:
            ok = sum(pool.map(take, range(12)))
    db.expire_all()
    assert ok == 5 and ai_quota.get_or_create_quota(db, admin.id).used == 5


# ------------------------------------------------------------------ отмена и воркер
def _gw(handler):
    return Gateway(transport=httpx.MockTransport(handler), resolver=lambda h_, p: ["93.184.216.34"], sleep=lambda s: None)


def _ok(d=None):
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(d or _draft(), ensure_ascii=False)}}],
                                     "usage": {"prompt_tokens": 50, "completion_tokens": 40}})


def _flag_cancel(db, item_id):
    """Администратор нажал «Отменить», пока модель отвечает (отдельная сессия)."""
    with sessionmaker(bind=db.get_bind())() as s:
        s.query(AIGenerationItem).filter_by(id=item_id).update({"cancel_requested": True})
        s.commit()


def _reserved(db):
    from sqlalchemy import func
    from app.models import AIUsageCounter
    db.expire_all()
    return db.query(func.coalesce(func.sum(AIUsageCounter.reserved_requests), 0)).scalar()


def _quota_used(db, admin_id):
    from app.models import AIQuota
    db.expire_all()
    return db.query(AIQuota.used).filter_by(admin_id=admin_id).scalar()


def test_cancel_pending_is_immediate_idempotent_and_refunds_quota(client, db, studio, admin):
    h, gw, drafts, body, _ = studio
    order = client.post("/admin/ai/orders", headers=h, json=body).json()
    used = _quota_used(db, admin.id)
    item_id = order["items"][0]["id"]
    r1 = client.post(f"/admin/ai/orders/{order['id']}/items/{item_id}/cancel", headers=h).json()
    r2 = client.post(f"/admin/ai/orders/{order['id']}/items/{item_id}/cancel", headers=h).json()  # повтор
    assert r1 == {"cancelled": 1, "cancel_requested": 0, "quota_refunded": 1}
    assert r2["cancelled"] == 0 and r2["quota_refunded"] == 0
    assert _quota_used(db, admin.id) == used - 1  # вернули ровно одну единицу
    assert _drain(db, gw) == 1  # отменённое воркер не берёт
    items = client.get(f"/admin/ai/orders/{order['id']}", headers=h).json()["items"]
    assert [i["status"] for i in items] == ["cancelled", "ready"]


def test_cancel_whole_order_before_processing(client, db, studio, admin):
    h, gw, drafts, body, _ = studio
    order = client.post("/admin/ai/orders", headers=h, json=body).json()
    used = _quota_used(db, admin.id)
    r = client.post(f"/admin/ai/orders/{order['id']}/cancel", headers=h).json()
    assert r["cancelled"] == 2 and r["quota_refunded"] == 2 and _quota_used(db, admin.id) == used - 2
    assert client.get(f"/admin/ai/orders/{order['id']}", headers=h).json()["status"] == "cancelled"
    assert _drain(db, gw) == 0


def test_cancel_while_model_answers_discards_result_and_closes_budget(client, db, studio, admin):
    h, _, _, body, _ = studio
    order = client.post("/admin/ai/orders", headers=h, json={**body, "count": 1}).json()
    item_id = order["items"][0]["id"]
    used = _quota_used(db, admin.id)

    def handler(r):
        _flag_cancel(db, item_id)  # отмена пришла, когда запрос уже у провайдера
        return _ok()

    assert worker.process_once(db, _gw(handler))
    item = db.get(AIGenerationItem, item_id)
    db.refresh(item)
    assert item.status == "cancelled" and item.task_id is None and item.finished_at
    assert db.query(Task).filter(Task.source == "ai").count() == 0
    assert _reserved(db) == 0  # резерв бюджета закрыт (запрос ушёл — списан)
    assert _quota_used(db, admin.id) == used  # обработка началась — квота не возвращается


def test_cancel_during_retry_stops_further_attempts(client, db, studio):
    h, _, _, body, _ = studio
    client.put("/admin/ai/settings/resilience", headers=h, json={"max_retries": 3})
    order = client.post("/admin/ai/orders", headers=h, json={**body, "count": 1}).json()
    item_id = order["items"][0]["id"]
    calls = []

    def handler(r):
        calls.append(1)
        _flag_cancel(db, item_id)
        return httpx.Response(500, json={"error": {"message": "boom"}})

    worker.process_once(db, _gw(handler))
    db.expire_all()
    assert db.get(AIGenerationItem, item_id).status == "cancelled"
    assert len(calls) == 1  # повторов после отмены нет
    assert _reserved(db) == 0


def test_cancel_during_failover_skips_backup_model(client, db, studio):
    h, _, _, body, _ = studio
    conn_id = client.get("/admin/ai/connections", headers=h).json()[0]["id"]
    backup = client.post("/admin/ai/models", headers=h, json={"connection_id": conn_id, "model_id": "gpt-backup"}).json()
    primary = [m for m in client.get("/admin/ai/models", headers=h).json() if m["model_id"] == "gpt-x"][0]
    client.put("/admin/ai/routes/exercise_generation", headers=h,
               json={"enabled": True, "allow_fallback": True, "chain": [{"model": primary["id"]}, {"model": backup["id"]}]})
    client.put("/admin/ai/settings/resilience", headers=h, json={"max_retries": 0})
    order = client.post("/admin/ai/orders", headers=h, json={**body, "count": 1}).json()
    item_id = order["items"][0]["id"]
    models = []

    def handler(r):
        models.append(json.loads(r.content)["model"])
        _flag_cancel(db, item_id)
        return httpx.Response(503, json={"error": {"message": "down"}})

    worker.process_once(db, _gw(handler))
    db.expire_all()
    assert models == ["gpt-x"]  # к резервной модели не переходили
    assert db.get(AIGenerationItem, item_id).status == "cancelled"
    assert _reserved(db) == 0


def test_cancel_of_item_held_by_crashed_worker_is_finalised(client, db, studio):
    h, gw, _, body, _ = studio
    order = client.post("/admin/ai/orders", headers=h, json={**body, "count": 1}).json()
    item = worker.claim_next(db)  # воркер взял задание и «упал»
    assert item.status == "processing" and item.locked_by == worker.WORKER_ID
    r = client.post(f"/admin/ai/orders/{order['id']}/items/{item.id}/cancel", headers=h).json()
    assert r == {"cancelled": 0, "cancel_requested": 1, "quota_refunded": 0}
    assert worker.claim_next(db) is None  # пока аренда жива — никто не берёт
    later = datetime.utcnow() + timedelta(seconds=worker.LEASE_S + 1)
    assert worker.claim_next(db, now=later) is None  # аренда истекла — не подхватили, а отменили
    db.expire_all()
    assert db.get(AIGenerationItem, item.id).status == "cancelled"


def test_cancel_finished_item_is_rejected(client, db, studio):
    h, gw, drafts, body, _ = studio
    order = client.post("/admin/ai/orders", headers=h, json={**body, "count": 1}).json()
    _drain(db, gw)
    item_id = order["items"][0]["id"]
    assert client.post(f"/admin/ai/orders/{order['id']}/items/{item_id}/cancel", headers=h).status_code == 409


def test_queue_status_shows_workers_counts_and_failures(client, db, studio, admin, content_manager_admin):
    h, gw, drafts, body, _ = studio
    drafts += [_draft(), "не json"]
    client.post("/admin/ai/orders", headers=h, json=body)
    _drain(db, gw)
    r = client.get("/admin/system/queue", headers=h)
    assert r.status_code == 200
    q = r.json()
    assert q["counts"]["ready"] == 1 and q["counts"]["failed"] == 1 and q["counts"]["pending"] == 0
    assert any(w["id"] == worker.WORKER_ID for w in q["workers"])
    assert q["stats_24h"]["finished"] == 2 and q["stats_24h"]["avg_s"] is not None
    assert q["failed"][0]["failure_reason"] and "sk-test" not in r.text
    assert client.get("/admin/system/queue", headers=authorization_header(content_manager_admin)).status_code == 403
