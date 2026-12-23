# tests/test_roles.py
"""Роли, группы преподавателей, приглашения и вузы (ВКР-02, docs/ROLES.md)."""
from datetime import datetime, timedelta

import pytest

from app.auth import create_access_token, hash_password
from app.models import (OrganizationInvite, OrganizationSubscription, GroupRoster, LearnerProfile, 
    Admin, Assignment, AssignmentAuthor, FeatureFlag, GroupInvite, GroupOwner, Organization,
    OrganizationTeacher, StudentGroup, StudentGroupMember, User, UserRole,
)
from app.services import feature_flags
from tests.conftest import authorization_header

NEW_TABLES = [OrganizationInvite.__table__, OrganizationSubscription.__table__, GroupRoster.__table__, LearnerProfile.__table__, OrganizationTeacher.__table__, Organization.__table__, AssignmentAuthor.__table__,
              GroupInvite.__table__, GroupOwner.__table__, UserRole.__table__]
GAME = "slope-field"


def make_user(db, name, role=None):
    user = User(username=name, email=f"{name}@example.com", hashed_password=hash_password("password123"))
    db.add(user)
    db.commit()
    if role:
        db.add(UserRole(user_id=user.id, role=role))
        db.commit()
    db.refresh(user)
    return user


def auth(user):
    return {"Authorization": f"Bearer {create_access_token({'sub': user.email})}"}


@pytest.fixture
def enabled(client, db):
    db.add(FeatureFlag(key="teacher_accounts", enabled=True, rules={}))
    db.commit()
    feature_flags.invalidate()


@pytest.fixture
def people(db, enabled):
    return {
        "student": make_user(db, "stud"),
        "other": make_user(db, "stud2"),
        "a": make_user(db, "teacher_a", "teacher"),
        "b": make_user(db, "teacher_b", "teacher"),
        "uni": make_user(db, "uni", "university"),
    }


def create_group(client, teacher, name="ИВТ-101"):
    r = client.post("/api/teacher/groups", json={"name": name}, headers=auth(teacher))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def invite(client, teacher, group_id):
    r = client.post(f"/api/teacher/groups/{group_id}/invites", headers=auth(teacher))
    assert r.status_code == 201, r.text
    return r.json()


def accept(client, user, code):
    return client.post("/api/invites/accept", json={"code": code}, headers=auth(user))


def assign(client, teacher, group_id, content_id=GAME):
    return client.post(f"/api/teacher/groups/{group_id}/assignments",
                       json={"content_type": "game", "content_id": content_id}, headers=auth(teacher))


# ------------------------------------------------------------------ регистрация

def register(client, name, **extra):
    return client.post("/api/register/", json={"username": name, "email": f"{name}@example.com",
                                              "password": "password123", **extra})


def test_registration_saves_role_on_server(client, db, enabled):
    client.base_url = "https://testserver"  # сессионная кука — Secure
    assert register(client, "prof", role="teacher").status_code == 200
    assert client.get("/api/account/role").json() == {"role": "teacher"}
    assert register(client, "pupil").status_code == 200
    assert client.get("/api/account/role").json() == {"role": "student"}
    rows = db.query(UserRole).all()
    assert [(r.role, r.assigned_by_admin_id) for r in rows] == [("teacher", None)]


@pytest.mark.parametrize("role", ["university", "admin", "superadmin", ""])
def test_registration_rejects_other_roles(client, db, enabled, role):
    assert register(client, "mallory", role=role).status_code == 422
    assert db.query(User).count() == 0


def test_teacher_registration_needs_the_flag(client, db):
    r = register(client, "prof", role="teacher")
    assert r.status_code == 403 and r.json()["detail"]["code"] == "teacher_registration_closed"
    assert db.query(User).count() == 0
    assert client.get("/api/public/status").json()["teacher_registration"] is False


def test_teacher_registration_does_not_create_staff(client, db, enabled):
    register(client, "prof", role="teacher")
    assert db.query(Admin).count() == 0
    assert client.get("/admin/learning/groups").status_code in (401, 403)


# ------------------------------------------------------------------ матрица прав

def test_only_own_groups_are_visible_and_editable(client, db, people):
    a, b = people["a"], people["b"]
    group = create_group(client, a)
    assert [g["id"] for g in client.get("/api/teacher/groups", headers=auth(a)).json()] == [group]
    assert client.get("/api/teacher/groups", headers=auth(b)).json() == []
    code = invite(client, a, group)
    assert accept(client, people["student"], code["code"]).status_code == 200
    assignment = assign(client, a, group).json()["assignments"][0]["id"]

    foreign = [
        ("get", f"/api/teacher/groups/{group}", None),
        ("put", f"/api/teacher/groups/{group}", {"name": "чужое"}),
        ("post", f"/api/teacher/groups/{group}/archive", None),
        ("post", f"/api/teacher/groups/{group}/restore", None),
        ("delete", f"/api/teacher/groups/{group}/members/{people['student'].id}", None),
        ("post", f"/api/teacher/groups/{group}/invites", None),
        ("delete", f"/api/teacher/groups/{group}/invites/{code['id']}", None),
        ("post", f"/api/teacher/groups/{group}/assignments", {"content_type": "game", "content_id": GAME}),
        ("post", f"/api/teacher/groups/{group}/assignments/{assignment}/withdraw", None),
    ]
    for method, url, body in foreign:
        kwargs = {"json": body} if body else {}
        assert getattr(client, method)(url, headers=auth(b), **kwargs).status_code == 404, url
        for outsider in (people["student"], people["uni"]):
            assert getattr(client, method)(url, headers=auth(outsider), **kwargs).status_code == 403, url
        assert getattr(client, method)(url, **kwargs).status_code == 401, url

    group_row = db.get(StudentGroup, group)
    db.refresh(group_row)
    assert (group_row.name, group_row.archived_at) == ("ИВТ-101", None)
    assert db.query(StudentGroupMember).count() == 1
    assert db.get(Assignment, assignment).status == "active"
    assert db.query(GroupInvite).filter(GroupInvite.revoked_at.isnot(None)).count() == 0


def test_own_invite_id_cannot_reach_another_group(client, people):
    a, b = people["a"], people["b"]
    mine, theirs = create_group(client, b, "B"), create_group(client, a, "A")
    foreign = invite(client, a, theirs)
    r = client.delete(f"/api/teacher/groups/{mine}/invites/{foreign['id']}", headers=auth(b))
    assert r.status_code == 404
    other = assign(client, a, theirs).json()["assignments"][0]["id"]
    r = client.post(f"/api/teacher/groups/{mine}/assignments/{other}/withdraw", headers=auth(b))
    assert r.status_code == 404


def test_staff_groups_and_assignments_stay_out_of_reach(client, db, people, admin):
    """Группа сотрудника преподавателю не видна; его назначение в своей группе — только для чтения."""
    staff = StudentGroup(name="Админская")
    db.add(staff)
    db.commit()
    a = people["a"]
    assert client.get(f"/api/teacher/groups/{staff.id}", headers=auth(a)).status_code == 404

    group = create_group(client, a)
    r = client.post("/admin/learning/assignments", headers=authorization_header(admin),
                    json={"target_type": "group", "target_id": group, "content_type": "game", "content_id": GAME})
    assert r.status_code == 201, r.text
    seen = client.get(f"/api/teacher/groups/{group}", headers=auth(a)).json()["assignments"]
    assert [x["own"] for x in seen] == [False]
    r = client.post(f"/api/teacher/groups/{group}/assignments/{r.json()['id']}/withdraw", headers=auth(a))
    assert r.status_code == 404


def test_teacher_assignment_reaches_the_student_without_staff_author(client, db, people):
    a, student = people["a"], people["student"]
    group = create_group(client, a)
    accept(client, student, invite(client, a, group)["code"])
    detail = assign(client, a, group).json()
    assert [(x["own"], x["recipients"]) for x in detail["assignments"]] == [(True, 1)]
    assert detail["members"] == [{"id": student.id, "username": "stud",
                                  "assignments_done": 0, "assignments_total": 1}]
    mine = client.get("/api/learning/assignments", headers=auth(student)).json()
    assert [(x["content_id"], x["status"]) for x in mine] == [(GAME, "active")]
    assert db.query(Assignment).one().created_by_admin_id is None
    assert assign(client, a, group).status_code == 409
    withdrawn = client.post(f"/api/teacher/groups/{group}/assignments/{detail['assignments'][0]['id']}/withdraw",
                            headers=auth(a))
    assert withdrawn.json()["assignments"] == []


# ------------------------------------------------------------------ приглашения

def test_invite_preview_and_repeated_accept(client, db, people):
    a, student = people["a"], people["student"]
    group = create_group(client, a)
    code = invite(client, a, group)["code"]
    assert db.query(GroupInvite).one().code_hash != code
    r = client.post("/api/invites/preview", json={"code": code}, headers=auth(student))
    assert r.json() == {"group": "ИВТ-101", "teacher": "teacher_a", "state": "can_join"}
    assert db.query(StudentGroupMember).count() == 0
    for _ in range(2):
        assert accept(client, student, code).json()["state"] == "already_member"
    assert db.query(StudentGroupMember).count() == 1
    assert client.post("/api/invites/preview", json={"code": code}).status_code == 401


def test_invite_never_moves_a_student_between_groups(client, db, people):
    a, b, student = people["a"], people["b"], people["student"]
    first, second = create_group(client, a, "A"), create_group(client, b, "B")
    accept(client, student, invite(client, a, first)["code"])
    r = accept(client, student, invite(client, b, second)["code"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "in_other_group"
    assert db.query(StudentGroupMember).one().group_id == first


@pytest.mark.parametrize("who", ["a", "b", "uni"])
def test_only_students_join(client, db, people, who):
    group = create_group(client, people["a"])
    r = accept(client, people[who], invite(client, people["a"], group)["code"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "not_student"
    assert db.query(StudentGroupMember).count() == 0


@pytest.mark.parametrize("broken", ["expired", "revoked", "archived", "teacher_demoted", "unknown"])
def test_dead_invite_is_refused(client, db, people, broken):
    a = people["a"]
    group = create_group(client, a)
    data = invite(client, a, group)
    code = data["code"]
    if broken == "expired":
        db.get(GroupInvite, data["id"]).expires_at = datetime.utcnow() - timedelta(seconds=1)
    elif broken == "revoked":
        assert client.delete(f"/api/teacher/groups/{group}/invites/{data['id']}", headers=auth(a)).json()["invites"] == []
    elif broken == "archived":
        client.post(f"/api/teacher/groups/{group}/archive", headers=auth(a))
    elif broken == "teacher_demoted":
        db.delete(db.get(UserRole, a.id))
    else:
        code = "x" * 32
    db.commit()
    r = accept(client, people["student"], code)
    assert r.status_code == 404 and r.json()["detail"]["code"] == "invite_invalid"
    assert db.query(StudentGroupMember).count() == 0


def test_teacher_removes_member(client, db, people):
    a, student = people["a"], people["student"]
    group = create_group(client, a)
    accept(client, student, invite(client, a, group)["code"])
    assert client.delete(f"/api/teacher/groups/{group}/members/{people['other'].id}",
                         headers=auth(a)).status_code == 404
    assert client.delete(f"/api/teacher/groups/{group}/members/{student.id}", headers=auth(a)).json()["members"] == []


def test_cookie_session_needs_csrf_token(client, db, people):
    client.base_url = "https://testserver"  # сессионная кука — Secure
    client.post("/api/login/", json={"email": "teacher_a@example.com", "password": "password123"})
    assert client.post("/api/teacher/groups", json={"name": "без токена"}).status_code == 403
    assert db.query(StudentGroup).count() == 0


# ------------------------------------------------------------------ вуз и сотрудники

def test_representative_sees_only_own_organization(client, db, people, admin):
    a, b, uni = people["a"], people["b"], people["uni"]
    other = make_user(db, "uni2", "university")
    header = authorization_header(admin)
    org = client.put(f"/admin/learning/accounts/{uni.id}/role", headers=header,
                     json={"role": "university", "organization_name": "СамГТУ"}).json()["organization"]
    client.put(f"/admin/learning/accounts/{other.id}/role", headers=header,
               json={"role": "university", "organization_name": "Другой"})
    r = client.put(f"/admin/learning/organizations/{org['id']}/teachers", headers=header, json={"add": [a.id]})
    assert r.json()["teacher_ids"] == [a.id]
    create_group(client, a, "A")
    create_group(client, b, "B")

    mine = client.get("/api/university/groups", headers=auth(uni)).json()
    assert [(t["username"], [g["name"] for g in t["groups"]]) for t in mine["teachers"]] == [("teacher_a", ["A"])]
    assert client.get("/api/university/groups", headers=auth(other)).json()["teachers"] == []
    for outsider in (a, people["student"]):
        assert client.get("/api/university/groups", headers=auth(outsider)).status_code == 403
    client.put(f"/admin/learning/organizations/{org['id']}/teachers", headers=header, json={"remove": [a.id]})
    assert client.get("/api/university/groups", headers=auth(uni)).json()["teachers"] == []


@pytest.mark.parametrize("staff", ["teacher_admin", "content_manager_admin"])
def test_only_superadmin_assigns_roles(client, db, people, staff, request):
    header = authorization_header(request.getfixturevalue(staff))
    r = client.put(f"/admin/learning/accounts/{people['student'].id}/role", headers=header, json={"role": "teacher"})
    assert r.status_code == 403
    r = client.put("/admin/learning/organizations/1/teachers", headers=header, json={})
    assert r.status_code == 403
    r = client.put(f"/admin/learning/accounts/{people['student'].id}/role",
                   headers=auth(people["student"]), json={"role": "teacher"})
    assert r.status_code == 403
    assert db.get(UserRole, people["student"].id) is None


def test_superadmin_can_return_account_to_student(client, db, people, admin):
    a = people["a"]
    r = client.put(f"/admin/learning/accounts/{a.id}/role", headers=authorization_header(admin),
                   json={"role": "student"})
    assert r.status_code == 200
    assert client.get("/api/teacher/groups", headers=auth(a)).status_code == 403


# ------------------------------------------------------------------ живая база без миграции

def test_without_flag_and_new_tables_existing_scenarios_work(client, db, admin):
    """Код с новыми моделями может заработать раньше миграции — старые сценарии не должны это заметить."""
    client.base_url = "https://testserver"  # сессионная кука — Secure
    # Удаляем через сессию фикстуры: повторный импорт conftest дал бы другую
    # базу, а отдельное соединение в PostgreSQL ждало бы её блокировок.
    db.commit()
    for table in NEW_TABLES:
        table.drop(bind=db.connection())
    db.commit()
    feature_flags.invalidate()
    user = make_user(db, "old")
    group = StudentGroup(name="Старая")
    db.add(group)
    db.commit()
    db.add(StudentGroupMember(group_id=group.id, user_id=user.id))
    db.commit()
    header = authorization_header(admin)
    assert client.post("/admin/learning/assignments", headers=header, json={
        "target_type": "group", "target_id": group.id, "content_type": "game", "content_id": GAME}).status_code == 201

    assert client.post("/api/login/", json={"email": user.email, "password": "password123"}).status_code == 200
    assert client.get("/api/me").status_code == 200
    assert client.get("/api/features").json()["teacher_accounts"] is False
    assert client.get("/api/public/status").json()["teacher_registration"] is False
    assert len(client.get("/api/learning/assignments").json()) == 1
    assert client.get("/api/learning/route").status_code == 200
    assert register(client, "fresh").status_code == 200
    assert client.get("/api/me").json()["username"] == "fresh"
    assert client.get("/admin/learning/groups", headers=header).status_code == 200
    assert client.get(f"/admin/learning/students/{user.id}", headers=header).status_code == 200
    for url in ("/api/account/role", "/api/teacher/groups", "/api/university/groups"):
        r = client.get(url, headers=auth(user))
        assert r.status_code == 404 and r.json()["detail"]["code"] == "feature_disabled", url
    assert client.put(f"/admin/learning/accounts/{user.id}/role", headers=header,
                      json={"role": "teacher"}).status_code == 404


def test_old_account_without_role_row_is_a_student(client, db, enabled):
    user = make_user(db, "veteran")
    assert client.get("/api/account/role", headers=auth(user)).json() == {"role": "student"}
    assert client.get("/api/teacher/groups", headers=auth(user)).status_code == 403


def test_targeted_enablement_needs_every_participant(client, db, admin):
    """Флаг выключен, но открыт списком: нужны superadmin, преподаватель и ученик."""
    teacher, student, outsider = make_user(db, "t1"), make_user(db, "s1"), make_user(db, "s2")
    flag = FeatureFlag(key="teacher_accounts", enabled=False, rules={"users": [teacher.id, student.id]})
    db.add(flag)
    db.commit()
    feature_flags.invalidate()
    header = authorization_header(admin)
    url = f"/admin/learning/accounts/{teacher.id}/role"
    assert client.put(url, headers=header, json={"role": "teacher"}).status_code == 404
    flag.rules = {"users": [teacher.id, student.id], "roles": ["superadmin"]}
    db.commit()
    feature_flags.invalidate()
    assert client.put(url, headers=header, json={"role": "teacher"}).status_code == 200

    code = invite(client, teacher, create_group(client, teacher))["code"]
    assert accept(client, outsider, code).status_code == 404
    assert accept(client, student, code).status_code == 200
    assert register(client, "prof", role="teacher").status_code == 403


# ---------------------------------------------------------------------------- выход из группы

def test_student_leaves_own_group_and_can_join_another(client, db, people):
    teacher, student = people["a"], people["student"]
    first, second = create_group(client, teacher), create_group(client, teacher, "ИВТ-202")
    accept(client, student, invite(client, teacher, first)["code"])
    assign(client, teacher, first)

    assert client.get("/api/account/group", headers=auth(student)).json()["group"] == {
        "name": "ИВТ-101", "teacher": teacher.username, "can_leave": True}
    assert client.post("/api/account/group/leave", headers=auth(student)).status_code == 200
    assert client.get("/api/account/group", headers=auth(student)).json() == {"group": None}
    assert client.get("/api/learning/assignments", headers=auth(student)).json() == []
    assert client.post("/api/account/group/leave", headers=auth(student)).status_code == 404
    assert accept(client, student, invite(client, teacher, second)["code"]).status_code == 200


def test_staff_group_cannot_be_left(client, db, people):
    group = StudentGroup(name="Служебная")
    db.add(group)
    db.flush()
    db.add(StudentGroupMember(group_id=group.id, user_id=people["student"].id))
    db.commit()
    header = auth(people["student"])
    assert client.get("/api/account/group", headers=header).json()["group"]["can_leave"] is False
    response = client.post("/api/account/group/leave", headers=header)
    assert response.status_code == 409 and response.json()["detail"]["code"] == "staff_group"
    assert db.query(StudentGroupMember).count() == 1


# ---------------------------------------------------------------------------- действия вуза

@pytest.fixture
def university(client, db, people):
    """Вуз с преподавателем people["a"]; второй преподаватель — вне вуза."""
    representative = make_user(db, "uni_rep", "university")
    organization = Organization(name="Вуз", representative_user_id=representative.id)
    db.add(organization)
    db.flush()
    db.add(OrganizationTeacher(teacher_user_id=people["a"].id, organization_id=organization.id))
    db.commit()
    outsider = make_user(db, "outside_teacher", "teacher")
    return {"rep": representative, "own": create_group(client, people["a"]),
            "foreign": create_group(client, outsider, "Чужая"), "outsider": outsider, "org": organization}


def test_university_manages_only_its_teachers_groups(client, db, people, university):
    rep, own, foreign = university["rep"], university["own"], university["foreign"]
    base = "/api/university/groups"
    accept(client, people["student"], invite(client, people["a"], own)["code"])

    detail = client.get(f"{base}/{own}", headers=auth(rep)).json()
    assert "members" not in detail and detail["member_count"] == 1 and detail["teacher"] == people["a"].username
    assert people["student"].username not in str(detail)
    assert client.put(f"{base}/{own}", headers=auth(rep), json={"name": "Новое имя"}).json()["name"] == "Новое имя"
    assert client.post(f"{base}/{own}/archive", headers=auth(rep)).json()["archived"] is True
    assert client.post(f"{base}/{own}/restore", headers=auth(rep)).json()["archived"] is False
    issued = client.post(f"{base}/{own}/assignments", headers=auth(rep),
                         json={"content_type": "game", "content_id": GAME}).json()["assignments"][0]
    assert issued["own"] is True
    # Преподаватель видит назначение вуза, но отозвать его не может.
    seen = client.get(f"/api/teacher/groups/{own}", headers=auth(people["a"])).json()["assignments"][0]
    assert seen["own"] is False
    assert client.post(f"/api/teacher/groups/{own}/assignments/{seen['id']}/withdraw",
                       headers=auth(people["a"])).status_code == 404
    assert client.post(f"{base}/{own}/assignments/{issued['id']}/withdraw",
                       headers=auth(rep)).json()["assignments"] == []

    for method, path, payload in (
            ("get", f"{base}/{foreign}", None), ("put", f"{base}/{foreign}", {"name": "x"}),
            ("post", f"{base}/{foreign}/archive", None), ("post", f"{base}/{foreign}/restore", None),
            ("post", f"{base}/{foreign}/assignments", {"content_type": "game", "content_id": GAME})):
        response = client.request(method.upper(), path, headers=auth(rep), json=payload)
        assert response.status_code == 404, (method, path, response.text)
    for user in (people["a"], people["student"]):
        assert client.put(f"{base}/{own}", headers=auth(user), json={"name": "x"}).status_code == 403
    assert db.get(StudentGroup, foreign).name == "Чужая"


def test_disconnected_teacher_leaves_the_university(client, db, university, people):
    db.query(OrganizationTeacher).delete()
    db.commit()
    assert client.get(f"/api/university/groups/{university['own']}",
                      headers=auth(university["rep"])).status_code == 404


# ---------------------------------------------------------------------------- поиск для админки

def test_only_superadmin_searches_accounts_and_organizations(client, db, people, university, admin,
                                                            content_manager_admin):
    header = authorization_header(admin)
    found = client.get("/admin/learning/accounts", headers=header, params={"q": "outside"}).json()
    assert [(a["username"], a["role"]) for a in found] == [("outside_teacher", "teacher")]
    everyone = client.get("/admin/learning/accounts", headers=header).json()
    assert people["student"].username not in [a["username"] for a in everyone]
    # Список по роли не обрезается: из него подключают преподавателей к вузу.
    for i in range(55):
        make_user(db, f"many_{i:02d}", "teacher")
    assert len(client.get("/admin/learning/accounts", headers=header, params={"role": "teacher"}).json()) > 55
    # Символы шаблона — обычные символы, а не «что угодно».
    assert client.get("/admin/learning/accounts", headers=header, params={"q": "%"}).json() == []
    organizations = client.get("/admin/learning/organizations", headers=header).json()
    assert organizations[0]["name"] == "Вуз" and organizations[0]["representative"]["active"] is True
    assert [t["id"] for t in organizations[0]["teachers"]] == [people["a"].id]
    for path in ("/admin/learning/accounts", "/admin/learning/organizations"):
        assert client.get(path, headers=authorization_header(content_manager_admin)).status_code == 403
        assert client.get(path, headers=auth(people["a"])).status_code in (401, 403)  # токен ученика — не сотрудника
