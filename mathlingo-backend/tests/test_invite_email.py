"""Письма-приглашения и SMTP: настоящие письма не отправляются, провайдер подменён."""
import smtplib
import threading

import pytest

from app.models import GroupInvite
from app.services import email, password_reset
from tests.test_roles import auth, create_group, enabled, make_user, people  # noqa: F401  — фикстуры


class FakeProvider(email.EmailProvider):
    def __init__(self, fail=()):
        self.letters, self.fail = [], dict(fail)

    def send(self, to, subject, body):
        if to in self.fail:
            raise self.fail[to]
        self.letters.append((to, subject, body))


@pytest.fixture
def mail(monkeypatch):
    provider = FakeProvider()
    monkeypatch.setattr(email, "smtp_provider", lambda: provider)
    monkeypatch.setenv("FRONTEND_BASE_URL", "https://math.example")
    return provider


def send(client, teacher, group_id, *addresses):
    return client.post(f"/api/teacher/groups/{group_id}/invites/email", headers=auth(teacher),
                       json={"emails": list(addresses)})


def test_hidden_until_smtp_is_configured(client, db, people, monkeypatch):
    monkeypatch.delenv("SMTP_HOST", raising=False)
    group = create_group(client, people["a"])
    detail = client.get(f"/api/teacher/groups/{group}", headers=auth(people["a"])).json()
    assert detail["email_available"] is False
    response = send(client, people["a"], group, "a@example.com")
    assert response.status_code == 409 and response.json()["detail"]["code"] == "email_not_configured"
    assert db.query(GroupInvite).count() == 0


def test_each_address_gets_a_working_link_with_a_fixed_text(client, db, people, mail):
    teacher = people["a"]
    group = create_group(client, teacher, "Группа\r\nBcc: x@evil.com https://evil.example/pay evil.com")
    response = send(client, teacher, group, "new@example.com", "NEW@example.com", people["student"].email)
    # Известный и незнакомый адрес неразличимы, повтор в списке не дублирует письмо.
    assert response.json()["sent"] == ["new@example.com", people["student"].email]
    assert response.json()["failed"] == [] and db.query(GroupInvite).count() == 1
    to, subject, body = mail.letters[0]
    assert to == "new@example.com" and subject == "Приглашение в группу MathLingo"
    first_line = body.split("\n")[0]
    assert "evil.com" not in body and "evil.example" not in body and "\r" not in first_line
    code = body.split("https://math.example/join#code=")[1].split()[0]
    accepted = client.post("/api/invites/accept", headers=auth(people["student"]), json={"code": code})
    assert accepted.status_code == 200


def test_failures_are_reported_and_dead_invite_is_revoked(client, db, people, mail):
    mail.fail = {"a@example.com": ConnectionError("down")}
    group = create_group(client, people["a"])
    response = send(client, people["a"], group, "a@example.com", "b@example.com")
    assert response.json()["sent"] == [] and response.json()["failed"] == ["a@example.com", "b@example.com"]
    assert db.query(GroupInvite).one().revoked_at is not None and mail.letters == []


def test_one_refused_address_does_not_stop_the_rest(client, db, people, mail):
    mail.fail = {"a@example.com": smtplib.SMTPRecipientsRefused({"a@example.com": (550, b"no such user")})}
    group = create_group(client, people["a"])
    answer = send(client, people["a"], group, "a@example.com", "b@example.com").json()
    assert answer["sent"] == ["b@example.com"] and answer["failed"] == ["a@example.com"]


def test_production_needs_the_site_address(monkeypatch):
    import app.config
    monkeypatch.setattr(app.config, "IS_LOCAL", False)
    monkeypatch.setenv("SMTP_HOST", "smtp.example.com")
    monkeypatch.setenv("SMTP_FROM", "a@example.com")
    monkeypatch.setenv("FRONTEND_BASE_URL", "")
    assert email.smtp_provider() is None
    monkeypatch.setenv("FRONTEND_BASE_URL", "https://math.example")
    assert email.smtp_provider() is not None


def test_limits_per_address_and_foreign_group(client, db, people, mail):
    teacher = people["a"]
    group = create_group(client, teacher)
    for _ in range(3):
        assert send(client, teacher, group, "same@example.com").json()["sent"] == ["same@example.com"]
    assert send(client, teacher, group, "same@example.com").json()["failed"] == ["same@example.com"]
    other = make_user(db, "other_mail", "teacher")
    assert send(client, other, group, "x@example.com").status_code == 404
    assert send(client, teacher, group, *[f"u{i}@example.com" for i in range(21)]).status_code == 422
    assert send(client, teacher, group, "not-an-address").status_code == 422


def test_teacher_daily_limit_sends_nothing_when_exceeded(client, db, people, mail, monkeypatch):
    from app.services import rate_limit
    monkeypatch.setattr(rate_limit, "INVITE_EMAIL_PER_TEACHER", rate_limit.Limit("invite_mail:t", 2, 60))
    group = create_group(client, people["a"])
    response = send(client, people["a"], group, "a@example.com", "b@example.com", "c@example.com")
    assert response.status_code == 429 and mail.letters == [] and db.query(GroupInvite).count() == 0


@pytest.mark.parametrize("env,expected", [
    ({}, None),
    ({"SMTP_HOST": "smtp.example.com"}, None),
    ({"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "a@example.com"}, ("starttls", 587)),
    ({"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "a@example.com", "SMTP_SECURITY": "ssl"}, ("ssl", 465)),
    ({"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "a@example.com", "SMTP_SECURITY": "none"}, None),
    ({"SMTP_HOST": "127.0.0.1", "SMTP_FROM": "a@example.com", "SMTP_SECURITY": "none"}, ("none", 587)),
    ({"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "a@example.com", "SMTP_PORT": "abc"}, None),
])
def test_smtp_settings(monkeypatch, env, expected):
    monkeypatch.setenv("FRONTEND_BASE_URL", "https://math.example")
    for name in ("SMTP_HOST", "SMTP_FROM", "SMTP_PORT", "SMTP_SECURITY", "SMTP_USER", "SMTP_PASSWORD"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    provider = email.smtp_provider()
    assert (provider and (provider.security, provider.port)) == expected


def test_password_reset_survives_a_broken_mail_server(client, db, monkeypatch, caplog):
    make_user(db, "forgetful")
    done = threading.Event()

    class Broken(email.EmailProvider):
        background = True

        def send(self, to, subject, body):
            try:
                raise OSError(f"cannot reach server for {to}: {body}")
            finally:
                done.set()

    monkeypatch.setattr(password_reset, "default_provider", lambda: Broken())
    known = client.post("/api/password-reset/request", json={"email": "forgetful@example.com"})
    unknown = client.post("/api/password-reset/request", json={"email": "nobody@example.com"})
    assert known.status_code == unknown.status_code == 204
    assert done.wait(5)
    assert "reset-password?token=" not in caplog.text
