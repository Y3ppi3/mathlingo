"""
Маршрут ученика при существующих попытках сценарных игр.

Регрессия: на PostgreSQL GET /api/learning/route падал с
`UndefinedFunction: could not identify an equality operator for type json` —
completed_games делал SELECT DISTINCT по (template_key, config), а у json в
Postgres нет оператора равенства. SQLite это прощал, поэтому прежние тесты
ошибку не видели. Эти тесты нужно гонять и на PostgreSQL:

    TEST_DATABASE_URL=postgresql://…/ml_test pytest tests/test_learning_route_postgres.py

Попытки создаются тем же эндпоинтом, что у игры (submit-attempt), а не
вставкой строк в обход логики.
"""
from datetime import datetime

from app.auth import create_access_token, hash_password
from app.models import Attempt, GameScenario, User
from app.services import learning
from tests.conftest import authorization_header


def _student(db, name, level="student"):
    u = User(username=name, email=f"{name}@example.com", hashed_password=hash_password("password123"), level=level)
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def _sh(user):
    return {"Authorization": f"Bearer {create_access_token({'sub': user.email})}"}


def _active(client, user, template, mode=None):
    url = f"/gamification/game-scenarios/active/{template}" + (f"?mode={mode}" if mode else "")
    r = client.get(url, headers=_sh(user))
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _submit(client, user, scenario_id, score=8, max_score=10):
    r = client.post(f"/gamification/game-scenarios/{scenario_id}/submit-attempt",
                    json={"score": score, "max_score": max_score}, headers=_sh(user))
    assert r.status_code == 200, r.text
    return r.json()


def _route(client, user):
    r = client.get("/api/learning/route", headers=_sh(user))
    assert r.status_code == 200, r.text  # раньше здесь был 500 на PostgreSQL
    return r.json()


def _status_of(route, game_id):
    found = [s["status"] for s in route["stages"] if s["content"]["id"] == game_id]
    assert len(found) == 1, (game_id, found)  # игра в маршруте ровно один раз
    return found[0]


def _stage(key, game, requires=()):
    return {"key": key, "title": key, "content": {"type": "game", "id": game}, "requires": list(requires)}


def _published_map(client, admin, stages):
    h = authorization_header(admin)
    mid = client.post("/admin/learning/maps", json={"title": "Анализ", "level": "student", "stages": stages}, headers=h).json()["id"]
    assert client.post(f"/admin/learning/maps/{mid}/publish", headers=h).status_code == 200
    return mid


def test_student_without_attempts_gets_auto_route(client, db):
    u = _student(db, "fresh")
    route = _route(client, u)
    assert route["source"] == "auto" and route["warnings"] == []
    assert all(s["status"] == "available" for s in route["stages"])
    assert learning.completed_games(db, u.id) == set()


def test_successful_attempt_marks_game_done_in_auto_route(client, db):
    u = _student(db, "solver")
    sid = _active(client, u, "derivfall")
    assert _submit(client, u, sid)["is_correct"] is True
    route = _route(client, u)
    assert route["source"] == "auto"
    assert _status_of(route, "deriv-fall") == "done"
    assert _status_of(route, "integral-builder") == "available"


def test_failed_attempt_does_not_count(client, db):
    u = _student(db, "unlucky")
    sid = _active(client, u, "derivfall")
    assert _submit(client, u, sid, score=2)["is_correct"] is False
    assert _status_of(_route(client, u), "deriv-fall") == "available"


def test_repeated_successful_attempts_do_not_inflate_progress(client, db):
    u = _student(db, "repeater")
    sid = _active(client, u, "derivfall")
    for _ in range(4):
        _submit(client, u, sid)
    assert db.query(Attempt).filter_by(user_id=u.id, content_type="game", is_correct=True).count() == 4
    assert learning.completed_games(db, u.id) == {"deriv-fall"}
    route = _route(client, u)
    assert [s["status"] for s in route["stages"]].count("done") == 1
    assert _status_of(route, "deriv-fall") == "done"


def test_several_scenarios_with_different_configs(client, db, admin):
    """Разные шаблоны, разные режимы одного шаблона и два сценария одной игры."""
    u = _student(db, "explorer")
    limits = _active(client, u, "mathlab", "limits")
    series = _active(client, u, "mathlab", "series")
    builtin_df = _active(client, u, "derivfall")
    # Второй опубликованный сценарий той же игры с другим конфигом (свой у админа).
    base = db.query(GameScenario).filter(GameScenario.id == builtin_df).one()
    custom = GameScenario(template_key="derivfall", config={**base.config, "time_limit": 99}, status="published",
                          published_at=datetime.utcnow(), created_by_admin_id=admin.id)
    db.add(custom)
    db.commit()
    for sid in (limits, series, builtin_df, custom.id, custom.id):
        _submit(client, u, sid)
    # Неуспешная попытка в другом режиме не должна засчитаться.
    _submit(client, u, _active(client, u, "mathlab", "slopefield"), score=1)

    assert learning.completed_games(db, u.id) == {"limits-approach", "series-filling", "deriv-fall"}
    route = _route(client, u)
    assert {g: _status_of(route, g) for g in ("limits-approach", "series-filling", "deriv-fall", "slope-field")} == {
        "limits-approach": "done", "series-filling": "done", "deriv-fall": "done", "slope-field": "available"}


def test_individual_group_and_default_routes_with_existing_attempts(client, db, admin):
    """Каждый источник маршрута отвечает 200 у ученика с успешными попытками."""
    h = authorization_header(admin)
    stages = [_stage("d", "deriv-fall"), _stage("i", "integral-builder", ["d"])]

    # default: общий прогресс засчитан в маршруте.
    u_default = _student(db, "by_default")
    _submit(client, u_default, _active(client, u_default, "derivfall"))
    default_map = _published_map(client, admin, stages)
    client.put(f"/admin/learning/maps/{default_map}/default", json={"is_default": True}, headers=h)
    route = _route(client, u_default)
    assert route["source"] == "default"
    assert {s["key"]: s["status"] for s in route["stages"]} == {"d": "done", "i": "available"}

    # group: карта из назначения — пройденным считается только засчитанное в назначение.
    u_group = _student(db, "in_group")
    _submit(client, u_group, _active(client, u_group, "derivfall"))
    gid = client.post("/admin/learning/groups", json={"name": "Группа"}, headers=h).json()["id"]
    client.put(f"/admin/learning/groups/{gid}/members", json={"add": [u_group.id]}, headers=h)
    group_map = _published_map(client, admin, stages)
    client.post("/admin/learning/assignments", json={"target_type": "group", "target_id": gid,
                                                     "content_type": "map", "content_id": str(group_map)}, headers=h)
    route = _route(client, u_group)
    assert route["source"] == "group"
    assert {s["key"]: s["status"] for s in route["stages"]} == {"d": "available", "i": "locked"}

    # individual: то же правило, плюс прохождение из назначения засчитывается.
    u_own = _student(db, "own_map")
    sid = _active(client, u_own, "derivfall")
    _submit(client, u_own, sid)
    own_map = _published_map(client, admin, stages)
    aid = client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u_own.id,
                                                           "content_type": "map", "content_id": str(own_map)}, headers=h).json()["id"]
    route = _route(client, u_own)
    assert route["source"] == "individual" and route["assignment_id"] == aid
    r = client.post(f"/gamification/game-scenarios/{sid}/submit-attempt",
                    json={"score": 9, "max_score": 10, "assignment_id": aid, "stage_key": "d"}, headers=_sh(u_own))
    assert r.json()["assignment"] == {"recorded": True, "completed": False}
    assert {s["key"]: s["status"] for s in _route(client, u_own)["stages"]} == {"d": "done", "i": "available"}


def test_admin_profile_loads_for_student_with_attempts(client, db, admin):
    """Профиль ученика тоже строит маршрут — на PostgreSQL он падал вместе с ним."""
    u = _student(db, "profiled")
    sid = _active(client, u, "derivfall")
    _submit(client, u, sid)
    _submit(client, u, sid)
    r = client.get(f"/admin/learning/students/{u.id}", headers=authorization_header(admin))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["attempts"]["game"] == {"total": 2, "correct": 2}
    assert body["route"]["done"] == 1
