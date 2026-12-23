"""Математический набор (детерминированная проверка), Playground и реестр промптов."""
import base64
import json
from fractions import Fraction

import httpx
import pytest

from app.ai import math_suite, prompts
from app.ai.gateway import Gateway, get_gateway
from app.models import AIPlaygroundRun
from main import app
from tests.conftest import authorization_header

KEY = base64.b64encode(b"p" * 32).decode()


# ------------------------------------------------------------ math suite
@pytest.mark.parametrize("item_id,answer,correct", [
    ("arith-1", "ОТВЕТ: 386", True), ("arith-1", "ОТВЕТ: 385", False),
    ("frac-1", "ОТВЕТ: 19/12", True), ("frac-1", "ОТВЕТ: 38/24", True), ("frac-1", "ОТВЕТ: 7/12", False),
    ("pct-1", "ОТВЕТ: 2484 рубля", True),
    ("quad-1", "ОТВЕТ: 3; 2", True), ("quad-1", "ОТВЕТ: 2", False),
    ("der-1", "ОТВЕТ: 3x² − 8x", True), ("der-1", "ОТВЕТ: 3x^2-8", False),
    ("der-2", "ОТВЕТ: x cos(x) + sin(x)", True),
    ("int-1", "ОТВЕТ: 2x³ + 2x + C", True), ("int-1", "ОТВЕТ: 2x^3+2x+5", True), ("int-1", "ОТВЕТ: 6x^3", False),
    ("mat-1", "ОТВЕТ: [[2, 1], [4, 3]]", True), ("mat-1", "ОТВЕТ: [[1, 2], [3, 4]]", False),
    ("vec-1", "ОТВЕТ: (5, −2, 2)", True), ("dot-1", "ОТВЕТ: 0", True),
    ("cos-1", "ОТВЕТ: 0,707", True), ("cos-1", "ОТВЕТ: 0.71", False),
    ("prob-1", "ОТВЕТ: 1/6", True), ("lim-1", "Answer: 6", True),
])
def test_math_checker(item_id, answer, correct):
    r = math_suite.check(math_suite.BY_ID[item_id], "Решение...\n" + answer)
    assert r["correct"] is correct, r


def test_math_checker_format_and_unparsed():
    assert math_suite.check(math_suite.BY_ID["arith-1"], "Получится 386")["format_ok"] is False
    r = math_suite.check(math_suite.BY_ID["der-1"], "ОТВЕТ: __import__('os')")
    assert r["correct"] is None  # не исполняется и не считается верным
    r = math_suite.check(math_suite.BY_ID["frac-1"], "ОТВЕТ: 1.5833333333")
    assert r["format_ok"] is False  # ожидалась дробь
    assert math_suite.BY_ID["frac-1"].expected == Fraction(19, 12)


def test_safe_eval_rejects_code():
    for bad in ("__import__('os').system('id')", "x.__class__", "(lambda: 1)()", "9**999999", "open('f')"):
        with pytest.raises(Exception):
            math_suite.safe_eval(bad, 1.0)


# ------------------------------------------------------------ playground
@pytest.fixture
def env(client, admin, monkeypatch):
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v1:{KEY}")
    monkeypatch.setenv("AI_ALLOW_MOCK_PROVIDER", "true")
    from app.ai import breaker
    breaker._local.clear()
    h = authorization_header(admin)

    def handler(r):
        body = json.loads(r.content)
        q = body["messages"][-1]["content"]
        text = "Считаем.\nОТВЕТ: 386" if "17 · 23" in q else "Не знаю"
        return httpx.Response(200, json={"choices": [{"message": {"content": text}}],
                                         "usage": {"prompt_tokens": 30, "completion_tokens": 10}})

    app.dependency_overrides[get_gateway] = lambda: Gateway(
        transport=httpx.MockTransport(handler), resolver=lambda h_, p: ["93.184.216.34"], sleep=lambda s: None)
    real = client.post("/admin/ai/connections", headers=h,
                       json={"provider": "openai", "name": "o", "secrets": {"api_key": "sk-test-playground-0000"}}).json()  # gitleaks:allow
    mock = client.post("/admin/ai/connections", headers=h, json={"provider": "mock", "name": "m"}).json()
    m_real = client.post("/admin/ai/models", headers=h, json={"connection_id": real["id"], "model_id": "gpt-x",
                                                              "input_price_per_mtok": "1", "output_price_per_mtok": "2",
                                                              "currency": "USD"}).json()
    m_mock = client.post("/admin/ai/models", headers=h, json={"connection_id": mock["id"], "model_id": "mock-small"}).json()
    return h, m_real["id"], m_mock["id"]


def test_playground_requires_cost_confirmation_for_real(client, env):
    h, real, mock = env
    body = {"model_ids": [real, mock], "suite": "math", "items": ["arith-1", "frac-1"]}
    est = client.post("/admin/ai/playground/estimate", headers=h, json=body).json()
    assert est["needs_confirmation"] and est["requests"] == 4 and est["unknown_price"] == []
    assert client.post("/admin/ai/playground/run", headers=h, json=body).status_code == 409
    r = client.post("/admin/ai/playground/run", headers=h, json={**body, "confirm_cost": True}).json()
    summary = {s["model_id"]: s for s in r["summary"]}
    assert summary[real]["math_correct"] == 1 and summary[real]["checked"] == 2 and summary[real]["cost"]
    assert summary[mock]["is_test"] is True  # тестовый адаптер помечен
    cells = r["cells"]
    assert all("check" in c for c in cells if c["ok"])
    # Ручная оценка объяснения сохраняется отдельно от автоматической проверки.
    assert client.post(f"/admin/ai/playground/runs/{r['id']}/rate", headers=h, json={"cell": 0, "rating": 4}).json()["ok"]


def test_playground_mock_only_needs_no_confirmation_and_limits(client, env, db):
    h, real, mock = env
    r = client.post("/admin/ai/playground/run", headers=h, json={"model_ids": [mock], "prompt": "2+2?"})
    assert r.status_code == 200 and r.json()["cells"][0]["is_test"]
    too_many = client.post("/admin/ai/playground/run", headers=h,
                           json={"model_ids": [1, 2, 3, 4, 5], "prompt": "x", "confirm_cost": True})
    assert too_many.status_code == 422
    assert client.post("/admin/ai/playground/run", headers=h, json={"model_ids": [mock]}).status_code == 422
    assert db.query(AIPlaygroundRun).count() == 1


def test_playground_flag_and_rbac(client, env, content_manager_admin):
    h, real, mock = env
    assert client.get("/admin/ai/playground/suites", headers=authorization_header(content_manager_admin)).status_code == 403
    client.put("/admin/feature-flags/ai_playground", headers=h, json={"enabled": False})
    assert client.get("/admin/ai/playground/suites", headers=h).status_code == 404


def test_playground_scenarios(client, env):
    h, *_ = env
    sid = client.post("/admin/ai/playground/scenarios", headers=h,
                      json={"name": "Дроби", "user_prompt": "3/4+1/4", "params": {"max_tokens": 100, "evil": 1}}).json()["id"]
    items = client.get("/admin/ai/playground/scenarios", headers=h).json()
    assert items[0]["params"] == {"max_tokens": 100}
    assert client.delete(f"/admin/ai/playground/scenarios/{sid}", headers=h).json()["ok"]


# ------------------------------------------------------------ prompts
def test_prompt_template_safety():
    allowed = ["language", "level"]
    assert prompts.validate_template("Язык $language, уровень ${level}", allowed) == []
    assert prompts.validate_template("$secret_key", allowed)
    assert prompts.validate_template("{{ config }}", allowed)
    out = prompts.render("Язык: $language", allowed, {"language": "$level ${level}"})
    assert out == "Язык: ＄level ＄{level}"  # значение не порождает новую подстановку


def test_prompt_registry_lifecycle(client, admin, content_manager_admin, db):
    hc, ha = authorization_header(content_manager_admin), authorization_header(admin)
    assert client.get("/admin/ai/prompts", headers=hc).json()[0]["uses_builtin"] is True
    bad = client.post("/admin/ai/prompts/assistant.hint/versions", headers=hc, json={"content": "Привет $password"})
    assert bad.status_code == 422
    v1 = client.post("/admin/ai/prompts/assistant.hint/versions", headers=hc,
                     json={"content": "Ты Чубзик. Язык $language. Уровень $level.", "note": "короче"}).json()
    assert v1["version"] == 1 and v1["status"] == "draft"
    # content_manager не публикует.
    assert client.post("/admin/ai/prompts/assistant.hint/versions/1/publish", headers=hc).status_code == 403
    assert client.post("/admin/ai/prompts/assistant.hint/versions/1/publish", headers=ha).json()["status"] == "published"
    assert prompts.active_text(db, "assistant.hint") == ("Ты Чубзик. Язык $language. Уровень $level.", 1)
    client.post("/admin/ai/prompts/assistant.hint/versions", headers=ha, json={"content": "Вариант 2: $language"})
    client.post("/admin/ai/prompts/assistant.hint/versions/2/publish", headers=ha)
    d = client.get("/admin/ai/prompts/assistant.hint/diff?a=1&b=2", headers=hc).json()["diff"]
    assert any(line.startswith("+Вариант 2") for line in d)
    client.post("/admin/ai/prompts/assistant.hint/rollback", headers=ha, json={"version": 1})
    assert prompts.active_text(db, "assistant.hint")[1] == 1
    client.post("/admin/ai/prompts/assistant.hint/rollback", headers=ha, json={"version": 0})
    assert prompts.active_text(db, "assistant.hint")[1] is None
    pv = client.post("/admin/ai/prompts/assistant.hint/preview", headers=hc,
                     json={"content": "Язык $language", "values": {"language": "English"}}).json()
    assert "НЕ сообщай окончательный ответ" in pv["rendered"] and pv["rendered"].endswith("Язык English")
    full = client.get("/admin/ai/prompts/assistant.hint", headers=hc).json()
    assert [v["status"] for v in full["versions"]] == ["archived", "archived"]


# ------------------------------------------------------------ отмена прогона (§9)
def _gw(handler):
    return lambda: Gateway(transport=httpx.MockTransport(handler), resolver=lambda h_, p: ["93.184.216.34"],
                           sleep=lambda s: None)


def _counters_clean(db):
    from app.models import AIUsageCounter
    db.expire_all()
    return all(c.reserved_requests == 0 and c.reserved_cost == 0 for c in db.query(AIUsageCounter).all())


def test_playground_cancel_skips_unstarted_cells_and_keeps_paid_answer(client, env, db, admin):
    from app.models import AIRequestLog
    from app.services import cache
    from app.models import AISetting
    h, real, mock = env
    # Ячейки по очереди: проверяется именно пропуск ещё не начатых (на PG прогон
    # идёт в несколько потоков, и все ячейки стартовали бы до нажатия «Стоп»).
    db.merge(AISetting(key="limits", value={"max_concurrency": 1}))
    db.commit()
    token = "run-cancel-0001"
    calls = []

    def handler(r):
        calls.append(1)
        # Сотрудник нажал «Остановить», пока первый запрос был у провайдера.
        assert client.post(f"/admin/ai/playground/run/{token}/cancel", headers=h).json()["cancel_requested"]
        return httpx.Response(200, json={"choices": [{"message": {"content": "ОТВЕТ: 386"}}],
                                         "usage": {"prompt_tokens": 30, "completion_tokens": 10}})

    app.dependency_overrides[get_gateway] = _gw(handler)
    body = {"model_ids": [real], "suite": "math", "items": ["arith-1", "frac-1", "pct-1"],
            "confirm_cost": True, "run_token": token}
    r = client.post("/admin/ai/playground/run", headers=h, json=body).json()
    assert len(calls) == 1  # остальные ячейки провайдеру не отправлялись
    assert r["cancelled"] is True and r["skipped"] == 2
    first, *rest = r["cells"]
    assert first["ok"] and first["after_cancel"] is True and first["cost"]  # ответ уже оплачен — сохранён
    assert all(c["error"] == "cancelled" and c["skipped"] for c in rest)
    assert db.query(AIRequestLog).filter(AIRequestLog.status == "ok").count() == 1
    assert _counters_clean(db)  # резервы бюджета сведены
    assert cache.get_client().get(f"ai:playground:cancel:{admin.id}:{token}") is None  # ключ убран
    # Повторный прогон с тем же ключом не считается остановленным.
    app.dependency_overrides[get_gateway] = _gw(lambda r_: httpx.Response(
        200, json={"choices": [{"message": {"content": "ОТВЕТ: 386"}}], "usage": {"prompt_tokens": 1, "completion_tokens": 1}}))
    again = client.post("/admin/ai/playground/run", headers=h, json={**body, "items": ["arith-1"]}).json()
    assert again["cancelled"] is False and again["cells"][0]["ok"]


def test_playground_cancel_during_retry_backoff_stops_before_next_attempt(client, env, db):
    h, real, mock = env
    token = "run-cancel-0002"
    calls = []

    def handler(r):
        calls.append(1)
        client.post(f"/admin/ai/playground/run/{token}/cancel", headers=h)
        return httpx.Response(503, json={"error": {"message": "overloaded"}})

    app.dependency_overrides[get_gateway] = _gw(handler)
    r = client.post("/admin/ai/playground/run", headers=h, json={
        "model_ids": [real], "prompt": "x", "confirm_cost": True, "run_token": token}).json()
    assert len(calls) == 1  # повтор после 503 не отправлен
    cell = r["cells"][0]
    assert cell["error"] == "cancelled" and cell["attempts_before_cancel"] == 1 and r["cancelled"]
    assert _counters_clean(db)


def test_playground_cancel_is_scoped_idempotent_and_validated(client, env, admin, db):
    from app.models import Admin as AdminModel
    from app.auth import hash_password
    h, real, mock = env
    other = AdminModel(email="other-ai@example.com", username="otherai", hashed_password=hash_password("password123"),
                       role="superadmin", is_active=True)
    db.add(other)
    db.commit()
    h2 = authorization_header(other)
    token = "shared-token-01"
    # Чужой сотрудник «отменяет» тот же ключ — прогон первого это не останавливает.
    assert client.post(f"/admin/ai/playground/run/{token}/cancel", headers=h2).status_code == 200
    r = client.post("/admin/ai/playground/run", headers=h, json={"model_ids": [mock], "prompt": "2+2?", "run_token": token}).json()
    assert r["cancelled"] is False and r["cells"][0]["ok"]
    # Повторная отмена — без ошибки; некорректный ключ отклоняется.
    for _ in range(2):
        assert client.post(f"/admin/ai/playground/run/{token}/cancel", headers=h).status_code == 200
    assert client.post("/admin/ai/playground/run/bad!token/cancel", headers=h).status_code in (404, 422)
    assert client.post("/admin/ai/playground/run", headers=h,
                       json={"model_ids": [mock], "prompt": "x", "run_token": "x y"}).status_code == 422


def test_playground_cancel_parallel_cells_consistent(client, env, db):
    """Параллельные ячейки: каждая либо выполнена, либо остановлена; резервы сведены."""
    from app.models import AISetting
    h, real, mock = env
    db.merge(AISetting(key="limits", value={"max_concurrency": 4}))
    db.commit()
    token = "run-cancel-0003"

    def handler(r):
        client.post(f"/admin/ai/playground/run/{token}/cancel", headers=h)
        return httpx.Response(200, json={"choices": [{"message": {"content": "ОТВЕТ: 1"}}],
                                         "usage": {"prompt_tokens": 2, "completion_tokens": 1}})

    app.dependency_overrides[get_gateway] = _gw(handler)
    r = client.post("/admin/ai/playground/run", headers=h, json={
        "model_ids": [real], "suite": "math", "items": ["arith-1", "frac-1", "pct-1", "quad-1"],
        "confirm_cost": True, "run_token": token}).json()
    assert r["cancelled"] is True
    for c in r["cells"]:
        assert (c["ok"] and c.get("after_cancel")) or c["error"] == "cancelled"
    assert _counters_clean(db)
