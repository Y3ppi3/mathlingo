"""Панель «Расходы и лимиты»: только действующие лимиты, периоды UTC, явные «нет данных» (docs/AI_LIMITS.md)."""
from datetime import datetime, timedelta
from decimal import Decimal

from app.ai import settings as ai_settings
from app.models import AIRequestLog, AIUsageCounter
from app.services import ai_limits
from tests.conftest import authorization_header


def _counter(db, scope, period, requests=0, reserved=0, cost="0"):
    db.add(AIUsageCounter(scope=scope, period_key=period, requests=requests, reserved_requests=reserved,
                          cost=Decimal(cost), reserved_cost=Decimal(0)))
    db.commit()


def test_resets_are_utc_calendar_boundaries():
    r = ai_limits._resets(datetime(2026, 12, 31, 23, 59))
    assert r["day"] == datetime(2027, 1, 1) and r["month"] == datetime(2027, 1, 1)
    r = ai_limits._resets(datetime(2026, 2, 10, 0, 0))
    assert r["day"] == datetime(2026, 2, 11) and r["month"] == datetime(2026, 3, 1)


def test_empty_state_unlimited_and_unsupported(client, admin):
    r = client.get("/admin/ai/limits", headers=authorization_header(admin))
    assert r.status_code == 200
    d = r.json()
    assert d["timezone"] == "UTC"
    bars = {b["key"]: b for b in d["bars"]}
    assert bars["global_daily_requests"]["used"] == 0 and bars["global_daily_requests"]["limit"] == 2000
    assert bars["global_daily_cost"]["limit"] is None  # без лимита по деньгам — не 0
    assert d["tokens"]["limit"] is None and d["tokens"]["day"]["input"] is None  # нет данных, а не 0
    assert set(d["unsupported"]) == {"weekly_requests", "token_budget", "per_model_limits"}
    assert d["external"]["provider_limits"] == "unavailable"
    assert d["students"] == {**d["students"], "active": 0, "at_limit": 0, "max_used": 0}


def test_usage_reserved_students_and_staff(client, admin, db):
    now = datetime.utcnow()
    day, month = f"day:{now:%Y-%m-%d}", f"month:{now:%Y-%m}"
    _counter(db, "global", day, requests=120, reserved=3, cost="1.25")
    _counter(db, "global", month, requests=900)
    _counter(db, f"admin:{admin.id}", day, requests=7)
    _counter(db, "user:1", day, requests=30)
    _counter(db, "user:2", day, requests=22)
    _counter(db, "user:3", day, requests=2)
    _counter(db, "user:4", f"day:{(now - timedelta(days=1)):%Y-%m-%d}", requests=30)  # вчера — не считается
    ai_settings.put(db, "limits", {"global_daily_cost": 5, "per_purpose_daily_requests": {"hint": 100}}, None)
    _counter(db, "purpose:hint", day, requests=80)
    d = client.get("/admin/ai/limits", headers=authorization_header(admin)).json()
    bars = {(b["key"], b.get("purpose")): b for b in d["bars"]}
    g = bars[("global_daily_requests", None)]
    assert g["used"] == 120 and g["reserved"] == 3 and g["reset_at"].endswith("Z")
    cost = bars[("global_daily_cost", None)]
    assert Decimal(cost["used"]) == Decimal("1.25") and Decimal(cost["limit"]) == 5
    assert bars[("per_admin_daily_requests", None)]["used"] == 7
    assert bars[("per_purpose_daily_requests", "hint")]["used"] == 80
    assert d["students"]["active"] == 3 and d["students"]["at_limit"] == 1 and d["students"]["near_limit"] == 1
    assert d["students"]["max_used"] == 30
    assert d["concurrency"]["in_flight_all_processes"] == 3


def test_tokens_and_missing_pricing_exclude_test_adapter(client, admin, db):
    for is_test, cost_known in ((False, False), (False, True), (True, False)):
        db.add(AIRequestLog(purpose="hint", status="ok", input_tokens=10, output_tokens=5, cost_known=cost_known,
                            is_test=is_test, created_at=datetime.utcnow()))
    db.commit()
    d = client.get("/admin/ai/limits", headers=authorization_header(admin)).json()
    assert d["tokens"]["day"] == {"input": 20, "output": 10, "ok_without_usage": 0, "ok_missing_pricing": 1}


def test_preview_warns_when_new_limit_below_usage(client, admin, db):
    now = datetime.utcnow()
    _counter(db, "global", f"day:{now:%Y-%m-%d}", requests=50)
    _counter(db, "user:9", f"day:{now:%Y-%m-%d}", requests=12)
    h = authorization_header(admin)
    w = client.post("/admin/ai/limits/preview", headers=h,
                    json={"global_daily_requests": 40, "global_monthly_requests": 1000, "per_user_daily_requests": 10}).json()["warnings"]
    keys = {x["key"]: x for x in w}
    assert set(keys) == {"global_daily_requests", "per_user_daily_requests"}
    assert keys["global_daily_requests"]["used"] == 50 and keys["per_user_daily_requests"]["students_over"] == 1
    assert client.post("/admin/ai/limits/preview", headers=h, json={"global_daily_requests": 60}).json()["warnings"] == []


def test_preview_ignores_unchanged_limits_even_if_exhausted(client, admin, db):
    """Форма присылает все поля: неизменённый (пусть и исчерпанный) лимит не предупреждает."""
    now = datetime.utcnow()
    day = f"day:{now:%Y-%m-%d}"
    _counter(db, "user:5", day, requests=30)                       # ученик на лимите 30
    _counter(db, "global", day, requests=10, cost="3")             # расход выше лимита денег 2
    ai_settings.put(db, "limits", {"global_daily_cost": 2, "per_purpose_daily_requests": {"hint": 5}}, None)
    _counter(db, "purpose:hint", day, requests=9)
    full = {**ai_settings.get(db, "limits"), "max_output_tokens": 1500}
    h = authorization_header(admin)
    assert client.post("/admin/ai/limits/preview", headers=h, json=full).json()["warnings"] == []
    # Новый лимит по назначению проверяется, даже если раньше его не было.
    _counter(db, "purpose:explanation", day, requests=3)
    w = client.post("/admin/ai/limits/preview", headers=h,
                    json={**full, "per_purpose_daily_requests": {"hint": 5, "explanation": 2}}).json()["warnings"]
    assert [(x["key"], x["purpose"], x["used"]) for x in w] == [("per_purpose_daily_requests", "explanation", 3)]


def test_limits_rbac(client, teacher_admin, content_manager_admin):
    assert client.post("/admin/ai/limits/preview", headers=authorization_header(teacher_admin), json={}).status_code == 403
    assert client.get("/admin/ai/limits", headers=authorization_header(teacher_admin)).status_code == 403


def test_usage_explicit_utc_range_and_fallback(client, admin, db):
    today = datetime.utcnow().replace(hour=12, minute=0, second=0, microsecond=0)
    rows = [(today, 0, "ok"), (today, 1, "ok"), (today, 0, "error"), (today - timedelta(days=3), 0, "ok")]
    for ts, hop, st in rows:
        db.add(AIRequestLog(purpose="hint", provider="openai", model="m", status=st, hop=hop, cost_known=False,
                            is_test=False, created_at=ts))
    db.commit()
    h = authorization_header(admin)
    d = client.get("/admin/ai/usage", headers=h, params={"group_by": "provider", "date_from": today.date().isoformat(),
                                                         "date_to": today.date().isoformat()}).json()
    row = d["rows"][0]
    assert row["attempts"] == 3 and row["ok"] == 2 and row["fallback_ok"] == 1
    assert d["range"]["timezone"] == "UTC"
    bad = client.get("/admin/ai/usage", headers=h, params={"date_from": "2026-05-02", "date_to": "2026-05-01"})
    assert bad.status_code == 422
