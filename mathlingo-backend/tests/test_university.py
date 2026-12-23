"""Подписка вуза (ВКР-15): заявка и активация, места, приглашения преподавателей, доступ в обоих кабинетах."""
from datetime import date, timedelta

import pytest

from app.models import (
    Organization, OrganizationSubscription, OrganizationTeacher, StudentGroup, StudentGroupMember, UserRole,
)
from app.services import email, subscription
from tests.conftest import authorization_header
from tests.test_roles import auth, create_group, make_user, people  # noqa: F401 — фикстуры
from tests.test_roles import enabled  # noqa: F401

SUB = "/api/university/subscription"


@pytest.fixture(autouse=True)
def no_mail(monkeypatch):
    monkeypatch.setattr(email, "smtp_provider", lambda: None)


@pytest.fixture
def organization(db, people):
    item = Organization(name="СамГТУ", representative_user_id=people["uni"].id)
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


def activate(client, admin, people, seats=2, months=3):
    r = client.post(f"{SUB}/request", json={"seats": seats, "months": months}, headers=auth(people["uni"]))
    assert r.status_code == 201, r.text
    item = r.json()["history"][0]["id"]
    r = client.post(f"/admin/learning/subscriptions/{item}/activate", json={"document": "Счёт 17"},
                    headers=authorization_header(admin))
    assert r.status_code == 200, r.text
    return item


def invite(client, people, address):
    return client.post("/api/university/teachers/invite", json={"email": address}, headers=auth(people["uni"]))


def answer(client, user, code, action="accept", **extra):
    return client.post(f"/api/account/organization-invites/{action}", json={"code": code, **extra}, headers=auth(user))


def test_months_and_renewal_do_not_leave_gaps(client, db, organization):
    assert subscription.add_months(date(2027, 1, 31), 1) == date(2027, 2, 28)
    assert subscription.add_months(date(2027, 11, 15), 3) == date(2028, 2, 15)
    day = date(2027, 3, 10)
    start, end = subscription.period_for(db, organization.id, 1, day)
    assert (start, end) == (day, date(2027, 4, 9))
    db.add(OrganizationSubscription(organization_id=organization.id, status="active", seats=1, months=1,
                                    starts_on=start, ends_on=end))
    db.commit()
    assert subscription.period_for(db, organization.id, 1, day) == (date(2027, 4, 10), date(2027, 5, 9))
    # Последний день входит в доступ, следующий — нет.
    assert subscription.current(db, organization.id, end) is not None
    assert subscription.current(db, organization.id, end + timedelta(days=1)) is None


def test_request_activation_and_access_in_both_cabinets(client, db, admin, people, organization):
    assert client.get("/api/account/access", headers=auth(people["a"])).json()["source"] is None
    assert invite(client, people, "teacher_a@example.com").json()["detail"]["code"] == "no_subscription"
    activate(client, admin, people)
    overview = client.get(SUB, headers=auth(people["uni"])).json()
    assert overview["seats"] == 2 and overview["until"] and overview["history"][0]["status"] == "active"

    made = invite(client, people, "Teacher_A@example.com").json()
    assert made["sent"] is False and answer(client, people["a"], made["code"], "preview").json()["state"] == "can_join"
    assert answer(client, people["a"], made["code"]).json() == {"organization": "СамГТУ", "state": "already_member"}
    access = client.get("/api/account/access", headers=auth(people["a"])).json()
    assert (access["source"], access["organization"], access["until"]) == ("organization", "СамГТУ", overview["until"])
    assert client.get(SUB, headers=auth(people["uni"])).json()["seats_used"] == 1

    # Отключение убирает доступ, но не группы; старой ссылкой не вернуться.
    group = create_group(client, people["a"])
    client.delete(f"/api/university/teachers/{people['a'].id}", headers=auth(people["uni"]))
    assert client.get("/api/account/access", headers=auth(people["a"])).json()["organization"] is None
    assert client.get(f"/api/teacher/groups/{group}", headers=auth(people["a"])).status_code == 200
    assert answer(client, people["a"], made["code"]).json()["detail"]["code"] == "used"


def test_student_becomes_teacher_only_by_consent(client, db, admin, people, organization):
    activate(client, admin, people)
    code = invite(client, people, "stud@example.com").json()["code"]
    student = people["student"]
    assert answer(client, student, code, "preview").json()["state"] == "needs_consent"
    assert answer(client, student, code).json()["detail"]["code"] == "needs_consent"
    assert db.query(UserRole).filter(UserRole.user_id == student.id).count() == 0
    # Чужой адрес приглашением не воспользуется.
    assert answer(client, people["other"], code, "preview").json()["state"] == "wrong_email"
    assert answer(client, people["other"], code, become_teacher=True).status_code == 409
    assert answer(client, student, code, become_teacher=True).status_code == 200
    assert db.get(UserRole, student.id).role == "teacher"
    # Преподавательский аккаунт может создать группу.
    create_group(client, student)


def test_states_that_block_acceptance(client, db, admin, people, organization):
    activate(client, admin, people, seats=5)
    group = create_group(client, people["b"])
    db.add(StudentGroupMember(group_id=group, user_id=people["student"].id))
    other = Organization(name="Другой", representative_user_id=make_user(db, "uni2", "university").id)
    db.add(other)
    db.flush()
    db.add(OrganizationTeacher(teacher_user_id=people["a"].id, organization_id=other.id))
    db.commit()
    for user, state in ((people["student"], "in_group"), (people["a"], "other_organization")):
        code = invite(client, people, user.email).json()["code"]
        assert answer(client, user, code, "preview").json()["state"] == state
        assert answer(client, user, code, become_teacher=True).json()["detail"]["code"] == state


def test_seats_are_enforced_everywhere(client, db, admin, people, organization):
    activate(client, admin, people, seats=1)
    first = invite(client, people, "teacher_a@example.com").json()["code"]
    second = invite(client, people, "teacher_b@example.com").json()["code"]
    assert answer(client, people["a"], first).status_code == 200
    assert answer(client, people["b"], second).json()["detail"]["code"] == "no_seats"
    assert invite(client, people, "x@example.com").json()["detail"]["code"] == "no_seats"
    r = client.put(f"/admin/learning/organizations/{organization.id}/teachers", json={"add": [people["b"].id]},
                   headers=authorization_header(admin))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "no_seats"
    assert subscription.seats_used(db, organization.id) == 1


def test_fewer_seats_than_connected_disconnects_nobody(client, db, admin, people, organization):
    """Мест стало меньше, чем подключено: все остаются, новых не принять."""
    first = activate(client, admin, people, seats=2)
    for who in ("a", "b"):
        answer(client, people[who], invite(client, people, people[who].email).json()["code"])
    client.post(f"/admin/learning/subscriptions/{first}/cancel", headers=authorization_header(admin))
    activate(client, admin, people, seats=1)
    overview = client.get(SUB, headers=auth(people["uni"])).json()
    assert (overview["seats"], overview["seats_used"]) == (1, 2)
    for who in ("a", "b"):
        assert client.get("/api/account/access", headers=auth(people[who])).json()["source"] == "organization"
    assert invite(client, people, "new@example.com").json()["detail"]["code"] == "no_seats"


def test_cancelled_and_expired_subscription(client, db, admin, people, organization):
    item = activate(client, admin, people)
    code = invite(client, people, "teacher_a@example.com").json()["code"]
    answer(client, people["a"], code)
    row = db.get(OrganizationSubscription, item)
    row.starts_on, row.ends_on = date(2020, 1, 1), date(2020, 2, 1)
    db.commit()
    access = client.get("/api/account/access", headers=auth(people["a"])).json()
    assert access["source"] is None and access["organization"] == "СамГТУ"
    assert client.get(SUB, headers=auth(people["uni"])).json()["history"][0]["expired"] is True
    # Функции преподавателя без подписки пока не блокируются: личного тарифа нет.
    create_group(client, people["a"])
    cancelled = client.post(f"/admin/learning/subscriptions/{item}/cancel", headers=authorization_header(admin)).json()
    assert cancelled["status"] == "cancelled"


def test_rights(client, db, admin, teacher_admin, people, organization):
    for who in ("a", "student"):
        assert client.get(SUB, headers=auth(people[who])).status_code == 403
        assert invite_as(client, people[who]).status_code == 403
    client.post(f"{SUB}/request", json={"seats": 2, "months": 1}, headers=auth(people["uni"]))
    again = client.post(f"{SUB}/request", json={"seats": 1, "months": 1}, headers=auth(people["uni"]))
    assert again.json()["detail"]["code"] == "already_requested"
    assert client.post(f"{SUB}/request", json={"seats": 1, "months": 2}, headers=auth(people["uni"])).status_code == 422
    item = db.query(OrganizationSubscription.id).scalar()
    for header in (authorization_header(teacher_admin), auth(people["uni"])):
        r = client.post(f"/admin/learning/subscriptions/{item}/activate", json={"document": "x"}, headers=header)
        assert r.status_code in (401, 403)
    assert client.post(f"/admin/learning/subscriptions/{item}/activate", json={"document": "  "},
                       headers=authorization_header(admin)).status_code == 422
    # Чужая организация не отзывает и не отключает.
    stranger = make_user(db, "uni2", "university")
    db.add(Organization(name="Чужой", representative_user_id=stranger.id))
    db.commit()
    activate_pending = client.post(f"/admin/learning/subscriptions/{item}/activate", json={"document": "d"},
                                   headers=authorization_header(admin))
    assert activate_pending.status_code == 200
    made = invite(client, people, "teacher_a@example.com").json()
    answer(client, people["a"], made["code"])
    assert client.delete(f"/api/university/teachers/{people['a'].id}", headers=auth(stranger)).status_code == 404
    pending = invite(client, people, "teacher_b@example.com").json()["invites"][0]["id"]
    assert client.delete(f"/api/university/invites/{pending}", headers=auth(stranger)).status_code == 404
    assert client.delete(f"/api/university/invites/{pending}", headers=auth(people["uni"])).json()["invites"] == []


def invite_as(client, user):
    return client.post("/api/university/teachers/invite", json={"email": "z@example.com"}, headers=auth(user))


def test_mail_is_sent_when_configured(client, db, admin, people, organization, monkeypatch):
    sent = []

    class Box:
        def send(self, to, subject, body):
            sent.append((to, body))

    monkeypatch.setattr(email, "smtp_provider", lambda: Box())
    activate(client, admin, people)
    made = invite(client, people, "teacher_a@example.com").json()
    assert made["sent"] is True and sent[0][0] == "teacher_a@example.com"
    assert f"/organization-invite#code={made['code']}" in sent[0][1]
