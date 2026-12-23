"""
Учебная архитектура (docs/LEARNING_ARCHITECTURE.md): проверка карт,
публикация с версиями, маршрут с запасными вариантами, назначения и их
выполнение, доступность игр, права. Сценарии из ТЗ (§31) помечены номерами.
"""
from app.auth import create_access_token, hash_password
from app.models import Assignment, AssignmentProgress, GameSetting, StudentGroupMember, User, UserGameProgress
from tests.conftest import authorization_header


def _student(db, name, level="student"):
    u = User(username=name, email=f"{name}@example.com", hashed_password=hash_password("password123"), level=level)
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def _sh(user):
    return {"Authorization": f"Bearer {create_access_token({'sub': user.email})}"}


def _stage(key, game, requires=(), title=None):
    return {"key": key, "title": title or key, "content": {"type": "game", "id": game}, "requires": list(requires)}


VALID = [_stage("a", "gauss_jordan"), _stage("b", "rank_recipe", ["a"]), _stage("c", "eigen_arrow", ["a"])]


def _published_map(client, admin, stages=VALID, **extra):
    h = authorization_header(admin)
    r = client.post("/admin/learning/maps", json={"title": "Линал", "level": "student", "stages": stages, **extra}, headers=h)
    assert r.status_code == 201, r.text
    mid = r.json()["id"]
    r = client.post(f"/admin/learning/maps/{mid}/publish", headers=h)
    assert r.status_code == 200, r.text
    return mid


def _progress(client, user, game, level="l1", stars=3, **ctx):
    return client.post("/api/games/progress", json={"game_id": game, "level_id": level, "stars": stars, **ctx}, headers=_sh(user))


# --------------------------------------------------------------- проверка карты

def _codes(client, admin, stages, level=None):
    r = client.post("/admin/learning/maps/validate", json={"stages": stages, "level": level}, headers=authorization_header(admin))
    assert r.status_code == 200, r.text
    return {e["code"] for e in r.json()["errors"]}, {w["code"] for w in r.json()["warnings"]}


def test_validation_catches_configuration_mistakes(client, db, admin):
    assert _codes(client, admin, [])[0] == {"empty_map"}
    assert "duplicate_key" in _codes(client, admin, [_stage("a", "gauss_jordan"), _stage("a", "rank_recipe")])[0]
    assert "duplicate_content" in _codes(client, admin, [_stage("a", "gauss_jordan"), _stage("b", "gauss_jordan")])[0]
    assert "unknown_content" in _codes(client, admin, [_stage("a", "no-such-game")])[0]
    assert "missing_requirement" in _codes(client, admin, [_stage("a", "gauss_jordan", ["zzz"])])[0]
    # Ключ уходит в адрес игры (?stage=) — кириллицу и пробелы отсекает уже схема запроса.
    r = client.post("/admin/learning/maps/validate", json={"stages": [_stage("этап 1", "gauss_jordan")]}, headers=authorization_header(admin))
    assert r.status_code == 422
    assert "self_requirement" in _codes(client, admin, [_stage("a", "gauss_jordan", ["a"])])[0]
    errors, _ = _codes(client, admin, [_stage("a", "gauss_jordan", ["b"]), _stage("b", "rank_recipe", ["a"])])
    assert {"invalid_order", "cycle"} <= errors
    assert "invalid_order" in _codes(client, admin, [_stage("a", "gauss_jordan", ["b"]), _stage("b", "rank_recipe")])[0]
    errors, warnings = _codes(client, admin, VALID, level="school")
    assert errors == set() and "level_mismatch" in warnings


def test_unsupported_content_type_rejected(client, db, admin):
    bad = [{"key": "a", "title": "x", "content": {"type": "sql", "id": "1"}, "requires": []}]
    assert "unsupported_content" in _codes(client, admin, bad)[0]


def test_invalid_map_cannot_be_published(client, db, admin):  # §31.5
    h = authorization_header(admin)
    mid = client.post("/admin/learning/maps", json={"title": "Битая", "stages": [_stage("a", "gauss_jordan", ["b"])]}, headers=h).json()["id"]
    r = client.post(f"/admin/learning/maps/{mid}/publish", headers=h)
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "invalid_map"
    assert client.get(f"/admin/learning/maps/{mid}", headers=h).json()["status"] == "draft"


def test_map_with_archived_game_cannot_be_published(client, db, admin):
    db.add(GameSetting(game_id="rank_recipe", status="archived"))
    db.commit()
    h = authorization_header(admin)
    mid = client.post("/admin/learning/maps", json={"title": "x", "stages": VALID}, headers=h).json()["id"]
    r = client.post(f"/admin/learning/maps/{mid}/publish", headers=h)
    assert r.status_code == 422
    assert any(e["code"] == "archived_content" for e in r.json()["detail"]["validation"]["errors"])


# --------------------------------------------------------------- маршрут

def test_no_configuration_gives_auto_route_by_level(client, db, admin):  # §31.1–4
    school = _student(db, "kid", level="school")
    r = client.get("/api/learning/route", headers=_sh(school))
    assert r.status_code == 200
    body = r.json()
    assert body["source"] == "auto" and body["map"] is None and body["warnings"] == []
    ids = [s["content"]["id"] for s in body["stages"]]
    assert "balance-scales" in ids and "gauss_jordan" not in ids  # школьный уровень
    assert all(s["status"] == "available" for s in body["stages"])

    no_level = _student(db, "fresh", level=None)
    body = client.get("/api/learning/route", headers=_sh(no_level)).json()
    assert body["source"] == "auto" and len(body["stages"]) >= 25  # весь каталог


def test_group_without_map_still_has_route(client, db, admin):  # §31.2
    u = _student(db, "g1")
    h = authorization_header(admin)
    gid = client.post("/admin/learning/groups", json={"name": "9А"}, headers=h).json()["id"]
    client.put(f"/admin/learning/groups/{gid}/members", json={"add": [u.id]}, headers=h)
    group = client.get("/admin/learning/groups", headers=h).json()[0]
    assert {w["code"] for w in group["warnings"]} == {"no_map"}
    assert client.get("/api/learning/route", headers=_sh(u)).json()["source"] == "auto"


def test_resolution_order_individual_group_default(client, db, admin):
    u = _student(db, "order")
    h = authorization_header(admin)
    default_id = _published_map(client, admin, [_stage("x", "tangent_beat")])
    assert client.put(f"/admin/learning/maps/{default_id}/default", json={"is_default": True}, headers=h).status_code == 200
    assert client.get("/api/learning/route", headers=_sh(u)).json()["source"] == "default"

    group_map = _published_map(client, admin)
    gid = client.post("/admin/learning/groups", json={"name": "Группа"}, headers=h).json()["id"]
    client.put(f"/admin/learning/groups/{gid}/members", json={"add": [u.id]}, headers=h)
    r = client.post("/admin/learning/assignments", json={"target_type": "group", "target_id": gid, "content_type": "map", "content_id": str(group_map)}, headers=h)
    assert r.status_code == 201, r.text
    assert client.get("/api/learning/route", headers=_sh(u)).json()["source"] == "group"

    own_map = _published_map(client, admin, [_stage("y", "limit_reach")])
    client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "map", "content_id": str(own_map)}, headers=h)
    body = client.get("/api/learning/route", headers=_sh(u)).json()
    assert body["source"] == "individual" and body["map"]["id"] == own_map


def test_archived_assigned_map_falls_back_with_warning(client, db, admin):  # §31.6
    u = _student(db, "fb")
    h = authorization_header(admin)
    mid = _published_map(client, admin)
    client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "map", "content_id": str(mid)}, headers=h)
    client.post(f"/admin/learning/maps/{mid}/archive", headers=h)
    body = client.get("/api/learning/route", headers=_sh(u)).json()
    assert body["source"] == "auto"
    assert body["warnings"][0]["code"] == "assigned_map_archived"
    # Назначение не закрыто молча и не подменено: видно как недоступное.
    mine = client.get("/api/learning/assignments", headers=_sh(u)).json()
    assert mine[0]["status"] == "unavailable" and mine[0]["problem"]["code"] == "map_archived"


def test_unavailable_game_in_assigned_map_is_flagged_not_completed(client, db, admin):  # §31.6
    u = _student(db, "flag")
    h = authorization_header(admin)
    mid = _published_map(client, admin)
    aid = client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "map", "content_id": str(mid)}, headers=h).json()["id"]
    client.put("/admin/learning/games/rank_recipe/status", json={"status": "archived"}, headers=h)
    route = client.get("/api/learning/route", headers=_sh(u)).json()
    assert {s["key"]: s["status"] for s in route["stages"]}["b"] == "unavailable"
    view = client.get("/api/learning/assignments", headers=_sh(u)).json()[0]
    assert view["status"] == "unavailable" and view["problem"]["code"] == "content_archived"
    # Остальные этапы всё равно засчитываются, но назначение не закрывается.
    _progress(client, u, "gauss_jordan", assignment_id=aid, stage_key="a")
    _progress(client, u, "eigen_arrow", assignment_id=aid, stage_key="c")
    progress = db.query(AssignmentProgress).filter_by(assignment_id=aid, user_id=u.id).one()
    assert sorted(progress.done) == ["a", "c"] and progress.completed_at is None
    summary = client.get("/admin/learning/overview", headers=h).json()
    assert summary["assignments"]["unavailable"][0]["id"] == aid


# --------------------------------------------------------------- назначения и выполнение

def test_assigned_game_completes_only_in_assignment_context(client, db, admin):  # §31.9–11
    u = _student(db, "solver")
    h = authorization_header(admin)
    aid = client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "game", "content_id": "gauss_jordan"}, headers=h).json()["id"]

    # Самостоятельная практика: прогресс есть, назначение не закрыто.
    assert _progress(client, u, "gauss_jordan").status_code == 200
    assert client.get("/api/learning/assignments", headers=_sh(u)).json()[0]["status"] == "active"
    # Уровень не пройден (0 звёзд) в контексте назначения — тоже не закрывает.
    r = _progress(client, u, "gauss_jordan", level="l2", stars=0, assignment_id=aid)
    assert r.json()["assignment"] == {"recorded": False, "reason": "not_passed"}
    # Пройден в контексте назначения — закрыто, с доказательством.
    r = _progress(client, u, "gauss_jordan", level="l3", stars=2, assignment_id=aid)
    assert r.json()["assignment"] == {"recorded": True, "completed": True}
    view = client.get("/api/learning/assignments", headers=_sh(u)).json()[0]
    assert view["status"] == "completed"
    row = db.query(AssignmentProgress).filter_by(assignment_id=aid, user_id=u.id).one()
    assert row.evidence[0]["level_id"] == "l3"


def test_other_students_assignment_and_wrong_game_not_recorded(client, db, admin):
    owner, other = _student(db, "owner"), _student(db, "other")
    h = authorization_header(admin)
    aid = client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": owner.id, "content_type": "game", "content_id": "gauss_jordan"}, headers=h).json()["id"]
    assert _progress(client, other, "gauss_jordan", assignment_id=aid).json()["assignment"]["reason"] == "not_assigned"
    assert _progress(client, owner, "rank_recipe", assignment_id=aid).json()["assignment"]["reason"] == "stage_mismatch"
    client.post(f"/admin/learning/assignments/{aid}/withdraw", headers=h)
    assert _progress(client, owner, "gauss_jordan", assignment_id=aid).json()["assignment"]["reason"] == "assignment_inactive"
    assert db.query(AssignmentProgress).count() == 0


def test_map_assignment_respects_prerequisites_and_version(client, db, admin):  # §31.13–14
    u = _student(db, "mapper")
    h = authorization_header(admin)
    mid = _published_map(client, admin)
    aid = client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "map", "content_id": str(mid)}, headers=h).json()["id"]
    # Этап b требует a.
    assert _progress(client, u, "rank_recipe", assignment_id=aid, stage_key="b").json()["assignment"]["reason"] == "stage_locked"
    assert _progress(client, u, "gauss_jordan", assignment_id=aid, stage_key="a").json()["assignment"]["recorded"] is True

    # Карту правят и публикуют v2 (этап c убран, добавлен новый): назначение
    # осталось на v1, выполненное не потеряно, общий прогресс цел.
    new_stages = [_stage("a", "gauss_jordan"), _stage("b", "rank_recipe", ["a"]), _stage("d", "basis_empire", ["b"])]
    client.put(f"/admin/learning/maps/{mid}", json={"title": "Линал v2", "level": "student", "stages": new_stages}, headers=h)
    assert client.get(f"/admin/learning/maps/{mid}", headers=h).json()["has_unpublished_changes"] is True
    # До публикации ученик видит старую версию.
    assert [s["key"] for s in client.get("/api/learning/assignments", headers=_sh(u)).json()[0]["stages"]] == ["a", "b", "c"]
    client.post(f"/admin/learning/maps/{mid}/publish", headers=h)
    view = client.get("/api/learning/assignments", headers=_sh(u)).json()[0]
    assert [s["key"] for s in view["stages"]] == ["a", "b", "c"] and view["done_count"] == 1
    # Общий прогресс отделён от назначения: попытка закрытого этапа (rank_recipe)
    # в назначение не засчитана, но в общий прогресс записана — обе строки целы.
    assert {p.game_id for p in db.query(UserGameProgress).filter_by(user_id=u.id)} == {"gauss_jordan", "rank_recipe"}

    _progress(client, u, "rank_recipe", assignment_id=aid, stage_key="b")
    r = _progress(client, u, "eigen_arrow", assignment_id=aid, stage_key="c")
    assert r.json()["assignment"] == {"recorded": True, "completed": True}
    # Новое назначение той же карты (после отзыва старого) берёт v2.
    client.post(f"/admin/learning/assignments/{aid}/withdraw", headers=h)
    a2 = client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "map", "content_id": str(mid)}, headers=h).json()
    assert a2["map_version"] == 2


def test_duplicate_active_assignment_rejected(client, db, admin):
    u = _student(db, "dup")
    h = authorization_header(admin)
    body = {"target_type": "user", "target_id": u.id, "content_type": "game", "content_id": "gauss_jordan"}
    assert client.post("/admin/learning/assignments", json=body, headers=h).status_code == 201
    r = client.post("/admin/learning/assignments", json=body, headers=h)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "duplicate"


def test_assignment_targets_validated(client, db, admin):
    h = authorization_header(admin)
    u = _student(db, "t")
    assert client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": 9999, "content_type": "game", "content_id": "gauss_jordan"}, headers=h).status_code == 404
    draft = client.post("/admin/learning/maps", json={"title": "d", "stages": VALID}, headers=h).json()["id"]
    assert client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "map", "content_id": str(draft)}, headers=h).status_code == 409
    client.put("/admin/learning/games/gauss_jordan/status", json={"status": "archived"}, headers=h)
    assert client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "game", "content_id": "gauss_jordan"}, headers=h).status_code == 409


def test_group_change_inherits_new_and_keeps_completed(client, db, admin):  # §31.12
    u = _student(db, "mover")
    h = authorization_header(admin)
    g1 = client.post("/admin/learning/groups", json={"name": "A"}, headers=h).json()["id"]
    g2 = client.post("/admin/learning/groups", json={"name": "B"}, headers=h).json()["id"]
    client.put(f"/admin/learning/groups/{g1}/members", json={"add": [u.id]}, headers=h)
    a1 = client.post("/admin/learning/assignments", json={"target_type": "group", "target_id": g1, "content_type": "game", "content_id": "gauss_jordan"}, headers=h).json()["id"]
    client.post("/admin/learning/assignments", json={"target_type": "group", "target_id": g2, "content_type": "game", "content_id": "rank_recipe"}, headers=h)
    _progress(client, u, "gauss_jordan", assignment_id=a1)

    # Перевод без move=true отклоняется — администратор видит конфликт.
    r = client.put(f"/admin/learning/groups/{g2}/members", json={"add": [u.id]}, headers=h)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "in_other_group"
    assert client.put(f"/admin/learning/groups/{g2}/members", json={"add": [u.id], "move": True}, headers=h).status_code == 200
    mine = client.get("/api/learning/assignments", headers=_sh(u)).json()
    assert [a["content_id"] for a in mine] == ["rank_recipe"]  # требования новой группы
    assert db.query(StudentGroupMember).filter_by(user_id=u.id).one().group_id == g2
    # Выполненное по прежней группе сохранено и видно в профиле.
    assert db.query(AssignmentProgress).filter_by(assignment_id=a1, user_id=u.id).one().completed_at is not None
    profile = client.get(f"/admin/learning/students/{u.id}", headers=h).json()
    assert profile["group"]["id"] == g2
    former = [a for a in profile["assignments"] if a.get("former")]
    assert [(a["id"], a["status"]) for a in former] == [(a1, "completed")]


# --------------------------------------------------------------- доступность игр

def test_archived_game_hidden_and_rejects_results(client, db, admin, user):
    h = authorization_header(admin)
    assert client.put("/admin/learning/games/speed-math/status", json={"status": "archived", "note": "переделка"}, headers=h).status_code == 200
    ids = [g["id"] for g in client.get("/api/games/catalog", headers=_sh(user)).json()["entries"]]
    assert "speed-math" not in ids and "number-line" in ids
    r = _progress(client, user, "speed-math")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "game_archived"
    games = {g["id"]: g for g in client.get("/admin/learning/games", headers=h).json()}
    assert games["speed-math"]["status"] == "archived" and games["number-line"]["status"] == "published"
    assert games["slope-field"]["scenario"]["kind"] == "builtin" and games["slope-field"]["scenario"]["tasks"] >= 8


def test_progress_survives_map_replacement(client, db, admin):  # §31.13–14
    """Карту по умолчанию заменили другой — заработанное в играх засчитано и в новой."""
    u = _student(db, "keeper")
    h = authorization_header(admin)
    _progress(client, u, "gauss_jordan")
    m1 = _published_map(client, admin)
    client.put(f"/admin/learning/maps/{m1}/default", json={"is_default": True}, headers=h)
    route = client.get("/api/learning/route", headers=_sh(u)).json()
    assert route["source"] == "default"
    assert {s["key"]: s["status"] for s in route["stages"]} == {"a": "done", "b": "available", "c": "available"}
    client.post(f"/admin/learning/maps/{m1}/archive", headers=h)
    m2 = _published_map(client, admin, [_stage("q", "gauss_jordan"), _stage("r", "tangent_beat", ["q"])])
    client.put(f"/admin/learning/maps/{m2}/default", json={"is_default": True}, headers=h)
    route = client.get("/api/learning/route", headers=_sh(u)).json()
    assert route["map"]["id"] == m2
    assert {s["key"]: s["status"] for s in route["stages"]} == {"q": "done", "r": "available"}
    assert db.query(UserGameProgress).filter_by(user_id=u.id).count() == 1


def test_assigned_map_route_shows_assignment_progress_not_self_practice(client, db, admin):  # §31.11
    """
    Маршрут из назначения показывает только засчитанное в назначение: иначе
    следующий этап выглядел бы открытым, а сервер отклонял бы его как закрытый.
    """
    u = _student(db, "consistent")
    h = authorization_header(admin)
    mid = _published_map(client, admin)
    aid = client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "map", "content_id": str(mid)}, headers=h).json()["id"]
    _progress(client, u, "gauss_jordan")  # самостоятельно, без контекста
    route = client.get("/api/learning/route", headers=_sh(u)).json()
    assert route["assignment_id"] == aid
    assert {s["key"]: s["status"] for s in route["stages"]} == {"a": "available", "b": "locked", "c": "locked"}
    view = client.get("/api/learning/assignments", headers=_sh(u)).json()[0]
    assert [s["status"] for s in view["stages"]] == ["available", "locked", "locked"]
    _progress(client, u, "gauss_jordan", level="l2", assignment_id=aid, stage_key="a")
    route = client.get("/api/learning/route", headers=_sh(u)).json()
    assert {s["key"]: s["status"] for s in route["stages"]} == {"a": "done", "b": "available", "c": "available"}


def test_unavailable_prerequisite_does_not_block_assignment(client, db, admin):
    """Одно правило везде: снятая игра-пререквизит не запирает следующие этапы."""
    u = _student(db, "unblocked")
    h = authorization_header(admin)
    mid = _published_map(client, admin, [_stage("a", "gauss_jordan"), _stage("b", "rank_recipe", ["a"])])
    aid = client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "map", "content_id": str(mid)}, headers=h).json()["id"]
    client.put("/admin/learning/games/gauss_jordan/status", json={"status": "archived"}, headers=h)
    view = client.get("/api/learning/assignments", headers=_sh(u)).json()[0]
    assert [s["status"] for s in view["stages"]] == ["unavailable", "available"]
    assert _progress(client, u, "rank_recipe", assignment_id=aid, stage_key="b").json()["assignment"] == {"recorded": True, "completed": False}


# --------------------------------------------------------------- права

def test_students_and_anonymous_cannot_use_admin_endpoints(client, db, user):  # §31.16
    for method, path, body in [
        ("get", "/admin/learning/games", None),
        ("put", "/admin/learning/games/gauss_jordan/status", {"status": "archived"}),
        ("post", "/admin/learning/maps", {"title": "x", "stages": []}),
        ("post", "/admin/learning/groups", {"name": "x"}),
        ("post", "/admin/learning/assignments", {"target_type": "user", "target_id": user.id, "content_type": "game", "content_id": "gauss_jordan"}),
        ("get", f"/admin/learning/students/{user.id}", None),
        ("get", "/admin/game-scenarios/preview-active/derivfall", None),
    ]:
        anon = getattr(client, method)(path, **({"json": body} if body else {}))
        assert anon.status_code == 401, (path, anon.status_code)
        as_student = getattr(client, method)(path, headers=_sh(user), **({"json": body} if body else {}))
        assert as_student.status_code in (401, 403), (path, as_student.status_code)
    assert db.query(GameSetting).count() == 0 and db.query(Assignment).count() == 0


def test_role_boundaries(client, db, teacher_admin, content_manager_admin):
    u = _student(db, "rb")
    teacher, cm = authorization_header(teacher_admin), authorization_header(content_manager_admin)
    # Учитель не публикует карты и не снимает игры; контент-менеджер не назначает.
    assert client.post("/admin/learning/maps", json={"title": "x", "stages": VALID}, headers=teacher).status_code == 403
    assert client.put("/admin/learning/games/gauss_jordan/status", json={"status": "archived"}, headers=teacher).status_code == 403
    assert client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "game", "content_id": "gauss_jordan"}, headers=cm).status_code == 403
    assert client.post("/admin/learning/groups", json={"name": "x"}, headers=cm).status_code == 403
    # Но оба видят сводку и профили.
    assert client.get("/admin/learning/overview", headers=teacher).status_code == 200
    assert client.get(f"/admin/learning/students/{u.id}", headers=cm).status_code == 200
    assert client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "game", "content_id": "gauss_jordan"}, headers=teacher).status_code == 201


def test_student_profile_exposes_no_secrets(client, db, admin):
    u = _student(db, "private")
    body = client.get(f"/admin/learning/students/{u.id}", headers=authorization_header(admin)).text
    assert "hashed_password" not in body and "$2b$" not in body and "token" not in body.lower()
    listing = client.get("/admin/learning/students?q=priv", headers=authorization_header(admin)).json()
    assert listing["total"] == 1 and "hashed_password" not in listing["items"][0]


def test_profile_distinguishes_no_activity(client, db, admin):
    u = _student(db, "idle")
    profile = client.get(f"/admin/learning/students/{u.id}", headers=authorization_header(admin)).json()
    assert profile["has_activity"] is False and profile["games"] == [] and profile["skills"] == []
    assert profile["route"]["source"] == "auto"


def test_restricted_content_stays_restricted_in_fallback(client, db, admin):  # §31.17
    u = _student(db, "rs")
    h = authorization_header(admin)
    client.put("/admin/learning/games/gauss_jordan/status", json={"status": "archived"}, headers=h)
    route = client.get("/api/learning/route", headers=_sh(u)).json()
    assert "gauss_jordan" not in [s["content"]["id"] for s in route["stages"]]
    # Снятая сценарная игра не оживает за счёт встроенного контента.
    client.put("/admin/learning/games/deriv-fall/status", json={"status": "archived"}, headers=h)
    r = client.get("/gamification/game-scenarios/active/derivfall", headers=_sh(u))
    assert r.status_code == 404 and r.json()["detail"]["code"] == "game_archived"


def test_due_date_with_timezone_is_stored_as_utc(client, db, admin):
    u = _student(db, "due")
    r = client.post("/admin/learning/assignments", json={"target_type": "user", "target_id": u.id, "content_type": "game",
                                                          "content_id": "gauss_jordan", "due_at": "2027-01-10T20:59:00+03:00"},
                    headers=authorization_header(admin))
    assert r.status_code == 201, r.text
    row = db.query(Assignment).one()
    assert row.due_at.tzinfo is None and (row.due_at.hour, row.due_at.minute) == (17, 59)
    assert client.get("/admin/learning/overview", headers=authorization_header(admin)).json()["assignments"]["due_soon"][0]["id"] == row.id
