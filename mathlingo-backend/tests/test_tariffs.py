"""Тарифы и платный доступ (ВКР-07)."""
from datetime import date, timedelta

import pytest
from fastapi.routing import APIRoute
from sqlalchemy import event

from app.models import Admin, FeatureFlag, Organization, OrganizationSubscription, OrganizationTeacher, UserSubscription
from app.routes import roster, teacher, university
from app.services import assistant_ai, feature_flags, subscription, tariffs
from tests.conftest import authorization_header
from tests.test_lesson_ai import KEY, connect
from tests.test_onboarding import enable
from tests.test_roles import auth, create_group, enabled, make_user, people  # noqa: F401 — фикстуры

ADMIN = "/admin/learning/user-subscriptions"
MINE = "/api/account/subscription"


def grant(client, admin, user, code, expect=201):
    r = client.post(ADMIN, json={"account": user.email, "code": code, "document": "Пилот"},
                    headers=authorization_header(admin))
    assert r.status_code == expect, r.text
    return r.json()


def mine(client, user):
    r = client.get(MINE, headers=auth(user))
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def on(db, people):
    enable(db, "tariffs")
    return people


def test_catalogue_prices():
    assert tariffs.OFFERS["student_1m"].price_kopecks == 30000
    for plan in tariffs.PLANS:
        monthly = [o["monthly_rub"] for o in tariffs.offers(plan)]
        assert [o["months"] for o in tariffs.offers(plan)] == [1, 3, 6, 12]
        assert all(a > b for a, b in zip(monthly, monthly[1:]))
    for student, teaching in zip(tariffs.offers("student"), tariffs.offers("teacher")):
        assert teaching["price_rub"] < student["price_rub"]


def test_off_by_default_and_the_table_is_not_read(client, db, admin, people):
    seen = []
    listener = lambda *args: seen.append(args[2])  # noqa: E731
    event.listen(db.get_bind(), "before_cursor_execute", listener)
    try:
        create_group(client, people["a"])
        assert client.get("/api/account/access", headers=auth(people["a"])).json() == {
            "source": None, "organization": None, "until": None}
        assert subscription.ai_paid(db, people["student"]) is True
        assert client.get(MINE, headers=auth(people["student"])).status_code == 404
        assert client.get(ADMIN, headers=authorization_header(admin)).status_code == 404
    finally:
        event.remove(db.get_bind(), "before_cursor_execute", listener)
    assert not [sql for sql in seen if "user_subscriptions" in sql]


def test_superadmin_rule_lets_staff_grant_before_users_see_anything(client, db, admin, people):
    """Шаг 2 включения: правило только для superadmin, сам флаг выключен."""
    db.add(FeatureFlag(key="tariffs", enabled=False, rules={"roles": ["superadmin"]}))
    db.commit()
    feature_flags.invalidate()
    grant(client, admin, people["a"], "teacher_1m")
    assert client.get(ADMIN, headers=authorization_header(admin)).status_code == 200
    assert client.get(MINE, headers=auth(people["a"])).status_code == 404
    assert subscription.ai_paid(db, people["student"]) is True
    create_group(client, people["b"])  # пользователей ограничения ещё не касаются


def test_free_student_then_paid_until_the_last_day(client, db, admin, on):
    student = on["student"]
    before = mine(client, student)
    assert before["paid"] is False and before["features"] == {"ads": True, "ai": False, "teaching": False}
    assert [o["code"] for o in before["offers"]] == ["student_1m", "student_3m", "student_6m", "student_12m"]
    assert before["payment_available"] is False

    item = grant(client, admin, student, "student_1m")
    assert item["price_rub"] is None and item["starts_on"] == str(subscription.today())
    after = mine(client, student)
    assert after["until"] == item["ends_on"] and after["features"] == {"ads": False, "ai": True, "teaching": False}

    row = db.get(UserSubscription, item["id"])
    row.starts_on, row.ends_on = subscription.today() - timedelta(days=30), subscription.today()
    db.commit()
    assert mine(client, student)["paid"] is True
    row.ends_on = subscription.today() - timedelta(days=1)
    db.commit()
    assert mine(client, student)["paid"] is False


def test_renewal_follows_the_paid_period_and_cancel_closes_it(client, db, admin, on):
    student = on["student"]
    first = grant(client, admin, student, "student_1m")
    second = grant(client, admin, student, "student_3m")
    assert second["starts_on"] == str(date.fromisoformat(first["ends_on"]) + timedelta(days=1))
    assert mine(client, student)["until"] == second["ends_on"]
    for item in (first, second):
        r = client.post(f"{ADMIN}/{item['id']}/cancel", headers=authorization_header(admin))
        assert r.status_code == 200 and r.json()["status"] == "cancelled"
    assert mine(client, student)["paid"] is False


def test_grant_refusals(client, db, admin, on):
    student, a = on["student"], on["a"]
    assert grant(client, admin, student, "teacher_1m", 409)["detail"]["code"] == "wrong_role"
    assert grant(client, admin, a, "student_1m", 409)["detail"]["code"] == "wrong_role"
    assert grant(client, admin, on["uni"], "teacher_1m", 409)["detail"]["code"] == "wrong_role"
    assert grant(client, admin, student, "student_2m", 422)["detail"]["code"] == "unknown_tariff"
    body = {"account": "nobody@example.com", "code": "student_1m", "document": "x"}
    assert client.post(ADMIN, json=body, headers=authorization_header(admin)).status_code == 404
    assert client.post(ADMIN, json={**body, "price_rub": 1}, headers=authorization_header(admin)).status_code == 422
    manager = Admin(username="cm", email="cm@example.com", hashed_password="x", role="content_manager")
    db.add(manager)
    db.commit()
    assert client.get(ADMIN, headers=authorization_header(manager)).status_code == 403
    assert client.post(ADMIN, json=body, headers=auth(student)).status_code in (401, 403)
    assert db.query(UserSubscription).count() == 0


def test_teacher_needs_a_plan_for_new_things_but_keeps_the_old(client, db, admin, people):
    teacher_a = people["a"]
    group = create_group(client, teacher_a)  # до тарифов
    link = client.post(f"/api/teacher/groups/{group}/invites", headers=auth(teacher_a)).json()
    enable(db, "tariffs")

    for method, path, body in (
        ("post", "/api/teacher/groups", {"name": "Новая"}),
        ("post", f"/api/teacher/groups/{group}/invites", None),
        ("post", "/api/teacher/groups/import", {"name": "Список", "content": "a@example.com"}),
    ):
        r = client.request(method.upper(), path, json=body, headers=auth(teacher_a))
        assert r.status_code == 403 and r.json()["detail"]["code"] == "subscription_required", (path, r.text)
    assert client.get(f"/api/teacher/groups/{group}", headers=auth(teacher_a)).status_code == 200
    assert client.delete(f"/api/teacher/groups/{group}/invites/{link['id']}", headers=auth(teacher_a)).status_code == 200
    assert client.post(f"/api/teacher/groups/{group}/archive", headers=auth(teacher_a)).status_code == 200
    access = client.get("/api/account/access", headers=auth(teacher_a)).json()
    assert access["required"] is True and access["until"] is None

    # Ученический тариф преподавателя не открывает.
    db.add(UserSubscription(user_id=teacher_a.id, plan="student", months=1, starts_on=subscription.today(),
                            ends_on=subscription.today()))
    db.commit()
    assert client.post("/api/teacher/groups", json={"name": "Х"}, headers=auth(teacher_a)).status_code == 403

    grant(client, admin, teacher_a, "teacher_3m")
    create_group(client, teacher_a, "После оплаты")
    assert mine(client, teacher_a)["features"] == {"ads": False, "ai": False, "teaching": True}
    assert client.get("/api/account/access", headers=auth(teacher_a)).json()["source"] == "personal"
    assert client.post("/api/teacher/groups", json={"name": "Чужой"}, headers=auth(people["b"])).status_code == 403
    for unpaid in (people["b"], people["uni"]):  # реклама — только у ученика
        assert mine(client, unpaid)["features"] == {"ads": False, "ai": False, "teaching": False}


def test_university_subscription_opens_teaching_and_expires(client, db, admin, on):
    organization = Organization(name="СамГТУ", representative_user_id=on["uni"].id)
    db.add(organization)
    db.commit()
    db.add(OrganizationTeacher(teacher_user_id=on["a"].id, organization_id=organization.id))
    paid = OrganizationSubscription(organization_id=organization.id, status="active", seats=3, months=1,
                                    starts_on=subscription.today(), ends_on=subscription.today())
    db.add(paid)
    db.commit()
    group = create_group(client, on["a"])
    assert mine(client, on["a"])["source"] == "organization"
    assert mine(client, on["uni"])["features"] == {"ads": False, "ai": False, "teaching": False}
    assert mine(client, on["uni"])["offers"] == []

    assignment = {"content_type": "topic", "content_id": "1"}
    paid.starts_on = paid.ends_on = subscription.today() - timedelta(days=1)
    db.commit()
    assert client.post("/api/teacher/groups", json={"name": "Х"}, headers=auth(on["a"])).status_code == 403
    r = client.post(f"/api/university/groups/{group}/assignments", json=assignment, headers=auth(on["uni"]))
    assert r.status_code == 403 and r.json()["detail"]["code"] == "subscription_required", r.text
    assert client.get(f"/api/university/groups/{group}", headers=auth(on["uni"])).status_code == 200


def test_chubzik_is_part_of_the_paid_student_plan(client, db, admin, on, monkeypatch):
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v1:{KEY}")
    enable(db, "ai_lessons")
    connect(db)
    student = on["student"]
    assert subscription.lesson_ai_actions(db, student) == []
    grant(client, admin, student, "student_1m")
    assert subscription.lesson_ai_actions(db, student) == ["hint", "mistake"]


def test_exam_hints_from_the_model_need_the_paid_plan(client, db, admin, on, monkeypatch):
    from app.models import ExamTask

    enable(db, "ai_assistant")
    task = ExamTask(exam="ege", track="profile", task_number=1, topic="Алгебра", statement="2+2", answer="4")
    db.add(task)
    db.commit()
    seen = []

    def fake(*args, **kwargs):
        seen.append(kwargs["ai_allowed_by_flag"])
        return assistant_ai.AIHint("disabled")

    monkeypatch.setattr(assistant_ai, "ai_hint", fake)
    ask = lambda: client.post(f"/api/exam/tasks/{task.id}/hint", json={"level": 1}, headers=auth(on["student"]))  # noqa: E731
    assert ask().status_code == 200
    grant(client, admin, on["student"], "student_1m")
    assert ask().status_code == 200
    assert seen == [False, True]


# Всё, что меняет кабинеты, разложено на платное и бесплатное: новый маршрут
# без решения уронит тест.
PAID = {
    "POST /api/teacher/groups", "POST /api/teacher/groups/{group_id}/invites",
    "POST /api/teacher/groups/{group_id}/invites/email", "POST /api/teacher/groups/{group_id}/assignments",
    "POST /api/teacher/groups/import", "POST /api/teacher/groups/{group_id}/roster",
    "POST /api/teacher/groups/{group_id}/roster/send", "POST /api/teacher/groups/{group_id}/roster/{row_id}/link",
}
PAID_BY_UNIVERSITY = {"POST /api/university/groups/{group_id}/assignments"}
FREE = {
    "PUT /api/teacher/groups/{group_id}", "POST /api/teacher/groups/{group_id}/archive",
    "POST /api/teacher/groups/{group_id}/restore", "DELETE /api/teacher/groups/{group_id}/members/{user_id}",
    "DELETE /api/teacher/groups/{group_id}/invites/{invite_id}",
    "POST /api/teacher/groups/{group_id}/assignments/{assignment_id}/withdraw",
    "DELETE /api/teacher/groups/{group_id}/roster/{row_id}",
    "PUT /api/university/groups/{group_id}", "POST /api/university/groups/{group_id}/archive",
    "POST /api/university/groups/{group_id}/restore",
    "POST /api/university/groups/{group_id}/assignments/{assignment_id}/withdraw",
    # Ученик отвечает на приглашение.
    "POST /api/account/invitations/{row_id}/accept", "POST /api/account/invitations/{row_id}/decline",
    # Кабинет подписки вуза: приглашения преподавателей сами требуют действующей подписки.
    "POST /api/university/subscription/request", "DELETE /api/university/subscription/request",
    "POST /api/university/teachers/invite", "DELETE /api/university/invites/{invite_id}",
    "DELETE /api/university/teachers/{user_id}",
    "POST /api/account/organization-invites/preview", "POST /api/account/organization-invites/accept",
}


def test_every_cabinet_change_is_classified():
    found = {}
    for router in (teacher.teacher_router, teacher.university_router, roster.router, university.router):
        for route in router.routes:
            assert isinstance(route, APIRoute)
            for method in route.methods - {"GET", "HEAD"}:
                found[f"{method} {route.path}"] = teacher.paying_teacher in [d.call for d in route.dependant.dependencies]
    assert set(found) == PAID | PAID_BY_UNIVERSITY | FREE
    assert {key for key, paid in found.items() if paid} == PAID
