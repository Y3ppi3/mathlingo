"""Список группы (ВКР-13): загрузка одним действием, дубликаты, письма, статусы и согласие ученика."""
import re
import smtplib

import pytest

from app.models import FeatureFlag, GroupInvite, GroupRoster, StudentGroup, StudentGroupMember
from app.services import email, rate_limit, roster
from tests.test_roles import auth, create_group, make_user, people  # noqa: F401 — фикстуры
from tests.test_roles import enabled  # noqa: F401

IMPORT = "/api/teacher/groups/import"


class Mail:
    def __init__(self):
        self.sent, self.fail = [], {}

    def send(self, to, subject, body):
        if to in self.fail:
            raise self.fail[to]
        self.sent.append((to, body))

    def code(self, to):
        return next(re.search(r"#code=(\S+)", body).group(1) for address, body in reversed(self.sent) if address == to)


@pytest.fixture
def mail(monkeypatch):
    box = Mail()
    monkeypatch.setattr(email, "smtp_provider", lambda: box)
    return box


@pytest.fixture
def no_mail(monkeypatch):
    monkeypatch.setattr(email, "smtp_provider", lambda: None)


def load(client, teacher, content, name="ИВТ-101"):
    r = client.post(IMPORT, json={"name": name, "content": content}, headers=auth(teacher))
    assert r.status_code == 201, r.text
    return r.json()


def statuses(client, teacher, group_id):
    rows = client.get(f"/api/teacher/groups/{group_id}", headers=auth(teacher)).json()["roster"]
    return {row["email"]: row["status"] for row in rows}


def test_parsing_accepts_common_shapes_and_reports_lines():
    content = ("\ufeffФИО;Email\r\nИванов Иван;Ivan@Example.com\nmaria@example.com,Мария Петрова\n"
               "Пётр <petr@example.com>\n\n;;\nбез адреса\nIVAN@example.com\nкривой@@example\n")
    entries, errors = roster.parse(content)
    assert entries == [("ivan@example.com", "Иванов Иван"), ("maria@example.com", "Мария Петрова"),
                       ("petr@example.com", "Пётр")]
    assert errors == [{"line": 7, "reason": "no_email"}, {"line": 8, "reason": "duplicate"},
                      {"line": 9, "reason": "bad_email"}]


def test_one_action_creates_group_sends_personal_letters_and_shows_who_joined(client, db, people, mail):
    teacher = people["a"]
    existing = make_user(db, "Known")  # почта Known@example.com
    result = load(client, teacher, "new@example.com; Новый\nknown@example.com\n")
    group = result["group"]["id"]
    assert result["added"] == 2 and result["links"] == [] and result["group"]["name"] == "ИВТ-101"
    assert sorted(to for to, _ in mail.sent) == ["known@example.com", "new@example.com"]
    assert mail.code("new@example.com") != mail.code("known@example.com")
    # Есть ли аккаунт, преподавателю не видно; никто не присоединён без согласия.
    assert statuses(client, teacher, group) == {"new@example.com": "invited", "known@example.com": "invited"}
    assert db.query(StudentGroupMember).count() == 0
    # Персональные приглашения не засоряют список общих ссылок.
    assert result["group"]["invites"] == []

    # Существующий аккаунт видит приглашение в приложении и подтверждает.
    mine = client.get("/api/account/invitations", headers=auth(existing)).json()["invitations"]
    assert [(i["group"], i["state"]) for i in mine] == [("ИВТ-101", "can_join")]
    assert client.get("/api/account/invitations", headers=auth(people["student"])).json()["invitations"] == []
    assert client.post(f"/api/account/invitations/{mine[0]['id']}/accept",
                       headers=auth(people["student"])).status_code == 404
    assert client.post(f"/api/account/invitations/{mine[0]['id']}/accept", headers=auth(existing)).json() == {"invitations": []}

    # Новый ученик регистрируется с другой почтой и вступает по личной ссылке.
    newcomer = make_user(db, "other_address")
    code = mail.code("new@example.com")
    assert client.post("/api/invites/accept", json={"code": code}, headers=auth(newcomer)).status_code == 200
    assert statuses(client, teacher, group) == {"new@example.com": "joined", "known@example.com": "joined"}
    # Личная ссылка одноразовая: чужой ею не воспользуется, владелец — может повторно.
    assert client.post("/api/invites/accept", json={"code": code}, headers=auth(people["other"])).status_code == 404
    assert client.post("/api/invites/accept", json={"code": code}, headers=auth(newcomer)).status_code == 200


def test_repeat_import_adds_nothing_and_sends_nothing(client, db, people, mail):
    teacher = people["a"]
    group = load(client, teacher, "a@example.com\nb@example.com")["group"]["id"]
    again = client.post(f"/api/teacher/groups/{group}/roster", json={"content": "A@EXAMPLE.com\nb@example.com\nc@example.com"},
                        headers=auth(teacher)).json()
    assert (again["added"], again["known"]) == (1, 2)
    assert db.query(GroupRoster).count() == 3 and len(mail.sent) == 3


def test_member_already_in_group_is_marked_and_not_mailed(client, db, people, mail):
    teacher = people["a"]
    group = create_group(client, teacher)
    db.add(StudentGroupMember(group_id=group, user_id=people["student"].id))
    db.commit()
    result = client.post(f"/api/teacher/groups/{group}/roster", json={"content": "stud@example.com"},
                         headers=auth(teacher)).json()
    assert result["group"]["roster"][0]["status"] == "joined" and mail.sent == []


def test_without_mail_links_are_returned_once(client, db, people, no_mail):
    teacher = people["a"]
    result = load(client, teacher, "x@example.com; Икс")
    group, link = result["group"]["id"], result["links"][0]
    assert result["group"]["roster"][0]["status"] == "not_sent" and link["name"] == "Икс"
    newcomer = make_user(db, "x")
    row = result["group"]["roster"][0]["id"]
    fresh = client.post(f"/api/teacher/groups/{group}/roster/{row}/link", headers=auth(teacher)).json()["code"]
    assert client.post("/api/invites/accept", json={"code": link["code"]}, headers=auth(newcomer)).status_code == 404
    assert client.post("/api/invites/accept", json={"code": fresh}, headers=auth(newcomer)).status_code == 200
    r = client.post(f"/api/teacher/groups/{group}/roster/send", json={}, headers=auth(teacher))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "email_not_configured"


def test_limit_leaves_the_rest_waiting_and_resend_finishes(client, db, people, mail, monkeypatch):
    teacher = people["a"]
    monkeypatch.setattr(rate_limit, "ROSTER_EMAIL_PER_TEACHER", rate_limit.Limit("t:roster", 50, 3600))
    group = load(client, teacher, "\n".join(f"s{i:02d}@example.com" for i in range(60)))["group"]["id"]
    found = list(statuses(client, teacher, group).values())
    assert len(mail.sent) == 50 and found.count("invited") == 50 and found.count("pending") == 10
    monkeypatch.setattr(rate_limit, "ROSTER_EMAIL_PER_TEACHER", rate_limit.Limit("t:roster2", 50, 3600))
    client.post(f"/api/teacher/groups/{group}/roster/send", json={}, headers=auth(teacher))
    assert len(mail.sent) == 60 and set(statuses(client, teacher, group).values()) == {"invited"}


def test_refused_address_and_dead_server(client, db, people, mail):
    teacher = people["a"]
    mail.fail = {"b@example.com": smtplib.SMTPRecipientsRefused({}), "d@example.com": OSError("down")}
    group = load(client, teacher, "a@example.com\nb@example.com\nc@example.com\nd@example.com\ne@example.com")["group"]["id"]
    assert statuses(client, teacher, group) == {"a@example.com": "invited", "b@example.com": "failed",
                                                "c@example.com": "invited", "d@example.com": "failed",
                                                "e@example.com": "pending"}
    # У неотправленного письма не остаётся действующей ссылки.
    assert db.query(GroupInvite).filter(GroupInvite.revoked_at.is_(None)).count() == 2


def test_removal_decline_and_other_group(client, db, people, mail):
    teacher = people["a"]
    group = load(client, teacher, "stud@example.com\nstud2@example.com")["group"]["id"]
    rows = {r["email"]: r["id"] for r in client.get(f"/api/teacher/groups/{group}", headers=auth(teacher)).json()["roster"]}
    code = mail.code("stud2@example.com")
    client.delete(f"/api/teacher/groups/{group}/roster/{rows['stud2@example.com']}", headers=auth(teacher))
    assert client.post("/api/invites/accept", json={"code": code}, headers=auth(people["other"])).status_code == 404

    elsewhere = create_group(client, people["b"], "Другая")
    db.add(StudentGroupMember(group_id=elsewhere, user_id=people["student"].id))
    db.commit()
    mine = client.get("/api/account/invitations", headers=auth(people["student"])).json()["invitations"]
    assert mine[0]["state"] == "in_other_group"
    r = client.post(f"/api/account/invitations/{mine[0]['id']}/accept", headers=auth(people["student"]))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "in_other_group"
    assert client.post(f"/api/account/invitations/{mine[0]['id']}/decline",
                       headers=auth(people["student"])).json() == {"invitations": []}
    assert statuses(client, teacher, group) == {"stud@example.com": "invited"}  # отказ преподавателю не виден


def test_rights_and_limits(client, db, people, mail):
    group = load(client, people["a"], "a@example.com")["group"]["id"]
    row = db.query(GroupRoster.id).scalar()
    for who in ("b", "student", "uni"):
        header = auth(people[who])
        for r in (client.post(f"/api/teacher/groups/{group}/roster", json={"content": "z@example.com"}, headers=header),
                  client.post(f"/api/teacher/groups/{group}/roster/send", json={}, headers=header),
                  client.post(f"/api/teacher/groups/{group}/roster/{row}/link", headers=header),
                  client.delete(f"/api/teacher/groups/{group}/roster/{row}", headers=header)):
            assert r.status_code in (403, 404), r.text
    many = "\n".join(f"m{i}@example.com" for i in range(roster.MAX_ROWS + 1))
    r = client.post(IMPORT, json={"name": "g", "content": many}, headers=auth(people["a"]))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "too_many"
    r = client.post(IMPORT, json={"name": "g", "content": "пусто"}, headers=auth(people["a"]))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "no_addresses"
    assert db.query(StudentGroup).count() == 1
    # Вуз не получает ни имён, ни адресов из списка.
    from app.models import Organization, OrganizationTeacher
    organization = Organization(name="Вуз", representative_user_id=people["uni"].id)
    db.add(organization)
    db.flush()
    db.add(OrganizationTeacher(teacher_user_id=people["a"].id, organization_id=organization.id))
    db.commit()
    seen = client.get(f"/api/university/groups/{group}", headers=auth(people["uni"])).text
    assert "a@example.com" not in seen and "roster" not in seen


def test_disabled_flag_closes_everything(client, db, people):
    db.query(FeatureFlag).filter(FeatureFlag.key == "teacher_accounts").update({"enabled": False})
    db.commit()
    from app.services import feature_flags
    feature_flags.invalidate()
    assert client.get("/api/account/invitations", headers=auth(people["student"])).status_code == 404
    assert client.post(IMPORT, json={"name": "g", "content": "a@example.com"}, headers=auth(people["a"])).status_code == 404
