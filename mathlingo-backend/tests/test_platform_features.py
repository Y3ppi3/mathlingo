"""Флаги функций (серверная проверка, критичные, журнал), режим обслуживания,
обратная связь (безопасный контекст, спам, обработка), уведомления."""
import pytest

from app.auth import create_access_token
from app.models import Feedback, FeatureFlagChange, Notification
from app.services import feature_flags, rate_limit
from tests.conftest import authorization_header


def uh(user):
    return {"Authorization": f"Bearer {create_access_token({'sub': user.email})}"}


def set_flag(client, admin, key, enabled, **kw):
    return client.put(f"/admin/feature-flags/{key}", json={"enabled": enabled, **kw}, headers=authorization_header(admin))


def test_flags_defaults_and_only_superadmin_changes(client, admin, content_manager_admin):
    flags = {f["key"]: f for f in client.get("/admin/feature-flags", headers=authorization_header(admin)).json()}
    assert flags["ai_assistant"]["enabled"] is False and flags["registration"]["enabled"] is True
    assert "csrf" not in flags and "auth" not in flags  # механизмы безопасности флагами не управляются
    assert set_flag(client, content_manager_admin, "leaderboard", False).status_code == 403
    assert set_flag(client, admin, "unknown", True).status_code == 404


def test_critical_flag_requires_confirm_and_reason(client, admin, db):
    assert set_flag(client, admin, "registration", False).status_code == 409
    assert set_flag(client, admin, "registration", False, confirm=True).status_code == 409
    r = set_flag(client, admin, "registration", False, confirm=True, reason="плановые работы")
    assert r.status_code == 200 and r.json()["enabled"] is False
    ch = db.query(FeatureFlagChange).one()
    assert ch.reason == "плановые работы" and ch.old_value["enabled"] is True


def test_registration_flag_enforced_server_side(client, admin):
    set_flag(client, admin, "registration", False, confirm=True, reason="r")
    r = client.post("/api/register/", json={"username": "new", "email": "n@example.com", "password": "password123"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "registration_closed"
    assert client.get("/api/public/status").json() == {"maintenance": False, "registration": False,
                                                     "teacher_registration": False}


def test_leaderboard_and_tutors_flags(client, admin, user):
    assert client.get("/api/games/leaderboard", headers=uh(user)).status_code == 200
    set_flag(client, admin, "leaderboard", False)
    assert client.get("/api/games/leaderboard", headers=uh(user)).status_code == 404
    set_flag(client, admin, "tutors", False)
    r = client.get("/api/tutors", headers=uh(user))
    assert r.status_code == 404 and r.json()["detail"]["code"] == "feature_disabled"


def test_maintenance_mode_blocks_students_not_admins(client, admin, user):
    set_flag(client, admin, "maintenance_mode", True, confirm=True, reason="миграция")
    r = client.get("/api/me", headers=uh(user))
    assert r.status_code == 503 and r.json()["code"] == "maintenance"
    assert client.get("/api/public/status").json()["maintenance"] is True
    assert client.get("/admin/feature-flags", headers=authorization_header(admin)).status_code == 200
    assert client.get("/healthz").status_code == 200
    set_flag(client, admin, "maintenance_mode", False, confirm=True, reason="готово")
    assert client.get("/api/me", headers=uh(user)).status_code == 200


def test_flag_read_failure_falls_back_to_default(monkeypatch, db):
    feature_flags.invalidate()

    class Broken:
        def get(self, *a, **k):
            raise RuntimeError("db down")

        def rollback(self):
            pass

    assert feature_flags.is_enabled(Broken(), "registration") is True
    assert feature_flags.is_enabled(Broken(), "ai_assistant") is False


def test_my_features(client, user):
    f = client.get("/api/features", headers=uh(user)).json()
    assert f["ai_assistant"] is False and f["leaderboard"] is True and "ai_content" not in f


def _student(db, name):
    from app.auth import hash_password
    from app.models import User
    u = User(username=name, email=f"{name}@example.com", hashed_password=hash_password("password123"))
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def test_targeting_applies_to_routes_not_only_to_features_list(client, admin, user, db):
    """Выключено глобально, включено адресно: маршрут, закрытый require_feature, тоже
    учитывает адресное включение (раньше — только глобальное значение)."""
    from app.models import StudentGroup, StudentGroupMember
    other = _student(db, "other")
    grouped = _student(db, "grouped")
    g = StudentGroup(name="pilot")
    db.add(g)
    db.commit()
    db.add(StudentGroupMember(group_id=g.id, user_id=grouped.id))
    db.commit()
    assert set_flag(client, admin, "tutors", False, rules={"users": [user.id], "groups": [g.id]}).status_code == 200
    assert client.get("/api/tutors", headers=uh(user)).status_code == 200      # по ученику
    assert client.get("/api/tutors", headers=uh(grouped)).status_code == 200   # по группе
    r = client.get("/api/tutors", headers=uh(other))
    assert r.status_code == 404 and r.json()["detail"] == {"code": "feature_disabled", "feature": "tutors"}
    assert client.get("/api/features", headers=uh(user)).json()["tutors"] is True
    assert client.get("/api/features", headers=uh(other)).json()["tutors"] is False
    # Без входа — не утечка флага, а обычный отказ авторизации маршрута.
    assert client.get("/api/tutors").status_code in (401, 404)


def test_targeting_by_staff_role(client, admin, content_manager_admin, teacher_admin):
    set_flag(client, admin, "ai_playground", False, rules={"roles": ["content_manager"]})
    from app.models import Admin  # noqa: F401
    r_cm = client.get("/admin/ai/playground/runs", headers=authorization_header(content_manager_admin))
    r_su = client.get("/admin/ai/playground/runs", headers=authorization_header(admin))
    assert r_su.status_code == 404 and r_su.json()["detail"]["code"] == "feature_disabled"
    assert r_cm.status_code != 404


def test_precedence_is_deterministic_global_on_wins(client, admin, user):
    # Глобально включено → включено для всех, правила адресации не сужают доступ.
    set_flag(client, admin, "leaderboard", True, rules={"users": [999999]})
    assert client.get("/api/games/leaderboard", headers=uh(user)).status_code == 200


def test_public_endpoints_do_not_leak_admin_configuration(client, admin, user):
    set_flag(client, admin, "tutors", False, rules={"users": [user.id], "roles": ["teacher"]}, reason="секретная причина")
    pub = client.get("/api/public/status")
    assert pub.json() == {"maintenance": False, "registration": True, "teacher_registration": False}
    mine = client.get("/api/features", headers=uh(user)).json()
    assert all(isinstance(v, bool) for v in mine.values())       # только итоговые значения
    assert not {"ai_content", "ai_playground"} & set(mine)       # флаги сотрудников ученику не видны
    assert "секретная" not in client.get("/api/features", headers=uh(user)).text


def test_flag_change_reaches_active_session_after_cache(client, admin, user, monkeypatch):
    """Активная сессия: после изменения флага следующий запрос видит новое значение
    (кэш процесса сбрасывается при записи; в других процессах — не дольше TTL 10 с)."""
    assert client.get("/api/games/leaderboard", headers=uh(user)).status_code == 200
    set_flag(client, admin, "leaderboard", False)
    assert client.get("/api/games/leaderboard", headers=uh(user)).status_code == 404
    set_flag(client, admin, "leaderboard", True)
    assert client.get("/api/games/leaderboard", headers=uh(user)).status_code == 200


def test_maintenance_keeps_admin_recovery_path(client, admin, user):
    """Режим обслуживания: сотрудник может войти заново и выключить режим."""
    set_flag(client, admin, "maintenance_mode", True, confirm=True, reason="работы")
    client.cookies.clear()
    r = client.post("/admin/login", json={"email": admin.email, "password": "password123"})
    assert r.status_code == 200
    assert client.post("/api/login/", json={"email": user.email, "password": "password123"}).status_code == 503
    off = set_flag(client, admin, "maintenance_mode", False, confirm=True, reason="готово")
    assert off.status_code == 200 and client.get("/api/public/status").json()["maintenance"] is False


# ------------------------------------------------------------------ feedback
def test_feedback_safe_context_and_scrub(client, user, db):
    r = client.post("/api/feedback", headers=uh(user), json={
        "category": "math_error", "message": "Ошибка в ответе, пишите на student-feedback@example.com токен eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdef",  # gitleaks:allow
        "ref_type": "exam_task", "ref_id": "17",
        "context": {"page": "/reset-password?token=SECRET123", "locale": "ru", "device": "mobile",
                    "cookie": "token=abc", "email": "x@y.z", "app_version": "1.2.3"}})
    assert r.status_code == 201
    f = db.query(Feedback).one()
    assert f.context == {"page": "/reset-password", "locale": "ru", "device": "mobile", "app_version": "1.2.3"}
    assert "student-feedback@example.com" not in f.message and "eyJhbGci" not in f.message
    assert f.priority == "high" and f.user_id == user.id


def test_feedback_validation_dedupe_honeypot_and_rate_limit(client, user, db, monkeypatch):
    assert client.post("/api/feedback", headers=uh(user), json={"category": "spam", "message": "abc"}).status_code == 422
    body = {"category": "ui", "message": "Кнопка уезжает"}
    a = client.post("/api/feedback", headers=uh(user), json=body).json()
    b = client.post("/api/feedback", headers=uh(user), json=body).json()
    assert a["id"] == b["id"] and b["duplicate"]
    client.post("/api/feedback", headers=uh(user), json={**body, "message": "бот", "website": "http://spam"})
    assert db.query(Feedback).count() == 1
    monkeypatch.setattr(rate_limit, "FEEDBACK_PER_ACCOUNT", rate_limit.Limit("feedback:acct", 2, 3600))
    codes = [client.post("/api/feedback", headers=uh(user), json={"category": "ui", "message": f"сообщение {i}"}).status_code
             for i in range(4)]
    assert 429 in codes
    assert client.post("/api/feedback", json=body).status_code == 401


def test_feedback_inbox_workflow_and_notification(client, user, admin, teacher_admin, content_manager_admin, db):
    fid = client.post("/api/feedback", headers=uh(user), json={"category": "bad_hint", "message": "Подсказка непонятная",
                                                              "ref_type": "hint", "ref_id": "5"}).json()["id"]
    # Преподаватель не видит ленту: там отзывы учеников чужих групп.
    assert client.get("/admin/feedback", headers=authorization_header(teacher_admin)).status_code == 403
    inbox = client.get("/admin/feedback?status=new", headers=authorization_header(content_manager_admin)).json()
    assert inbox["total"] == 1 and inbox["items"][0]["category"] == "bad_hint"
    h = authorization_header(admin)
    r = client.patch(f"/admin/feedback/{fid}", json={"priority": "high", "assignee_admin_id": admin.id}, headers=h)
    assert r.json()["priority"] == "high" and r.json()["assignee_admin_id"] == admin.id
    client.post(f"/admin/feedback/{fid}/notes", json={"text": "внутренняя заметка"}, headers=h)
    client.post(f"/admin/feedback/{fid}/notes", json={"text": "Спасибо, исправим", "reply": True}, headers=h)
    r = client.patch(f"/admin/feedback/{fid}", json={"status": "resolved"}, headers=h)
    kinds = [e["kind"] for e in r.json()["events"]]
    assert kinds == ["priority", "assign", "note", "reply", "status"]
    mine = client.get("/api/feedback/mine", headers=uh(user)).json()[0]
    assert mine["status"] == "resolved"
    assert [e["kind"] for e in mine["events"]] == ["reply", "status"]  # внутренние заметки ученик не видит
    assert all(e["admin_id"] is None for e in mine["events"])
    notes = client.get("/api/notifications", headers=uh(user)).json()
    assert notes["unread"] == 2 and {n["kind"] for n in notes["items"]} == {"feedback_reply"}
    assert client.get("/admin/feedback", headers=uh(user)).status_code in (401, 403)


# ------------------------------------------------------------- notifications
def test_notifications_prefs_read_and_isolation(client, user, db):
    from app.auth import hash_password
    from app.models import User
    from app.services import notifications
    other = User(username="o", email="o@example.com", hashed_password=hash_password("password123"))
    db.add(other)
    db.commit()
    r = client.put("/api/notifications/preferences", headers=uh(user),
                   json={"disabled_kinds": ["recommendation", "feedback_reply", "bogus"]})
    assert r.json()["disabled_kinds"] == ["recommendation"]  # обязательные не отключаются
    assert notifications.notify(db, user.id, "recommendation", {}) is False
    assert notifications.notify(db, user.id, "system", {"text_key": "x"}) is True
    assert notifications.notify(db, user.id, "assignment_new", {"title": "t"}, dedupe_key="a:1") is True
    assert notifications.notify(db, user.id, "assignment_new", {"title": "t"}, dedupe_key="a:1") is False
    n_other = Notification(user_id=other.id, kind="system", params={})
    db.add(n_other)
    db.commit()
    assert client.post(f"/api/notifications/{n_other.id}/read", headers=uh(user)).status_code == 404
    data = client.get("/api/notifications", headers=uh(user)).json()
    assert data["unread"] == 2
    client.post("/api/notifications/read-all", headers=uh(user))
    assert client.get("/api/notifications", headers=uh(user)).json()["unread"] == 0


def test_assignment_creates_notification(client, admin, user, db):
    from app.models import StudentGroup, StudentGroupMember
    g = StudentGroup(name="9А")
    db.add(g)
    db.commit()
    db.add(StudentGroupMember(group_id=g.id, user_id=user.id))
    db.commit()
    games = client.get("/admin/learning/games", headers=authorization_header(admin))
    game_id = games.json()[0]["id"] if games.status_code == 200 and games.json() else None
    if game_id is None:
        pytest.skip("нет игр в каталоге тестовой БД")
    r = client.post("/admin/learning/assignments", headers=authorization_header(admin),
                    json={"target_type": "group", "target_id": g.id, "content_type": "game", "content_id": game_id})
    assert r.status_code in (200, 201), r.text
    items = client.get("/api/notifications", headers=uh(user)).json()["items"]
    assert items and items[0]["kind"] == "assignment_new"


def test_wired_flags_are_really_checked_by_code():
    """Флаг, показанный в админке как действующий, должен где-то проверяться кодом
    (иначе переключатель обманывает администратора)."""
    from pathlib import Path

    from app.services import feature_flags
    root = Path(__file__).resolve().parents[1]
    sources = [p for p in (root / "app").rglob("*.py") if p.name != "feature_flags.py"] + [root / "main.py"]
    code = "\n".join(p.read_text(encoding="utf-8") for p in sources)
    for key, d in feature_flags.REGISTRY.items():
        used = f'"{key}"' in code
        assert used == d.wired, f"{key}: wired={d.wired}, а использование в коде: {used}"
