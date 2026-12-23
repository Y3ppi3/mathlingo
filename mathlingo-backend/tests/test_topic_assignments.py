"""Назначения тем (ВКР-14): кому, что считается выполнением, кто что видит."""
from datetime import datetime, timedelta

import pytest
from sqlalchemy import event

from app.models import Assignment, AssignmentProgress, CatalogSkill, FeatureFlag, Skill, Task
from app.services import feature_flags
from tests.test_onboarding import enable, student  # noqa: F401 — фикстура
from tests.test_roles import GAME, accept, assign, auth, create_group, invite, make_user

CODE, OTHER_CODE = "power_rule", "derivative_at_point"


class World:
    """Преподаватель, группа из учеников и только флаг teacher_accounts."""

    def __init__(self, client, db, first, members=2):
        enable(db, "teacher_accounts")
        self.client, self.db = client, db
        self.teacher = make_user(db, "prof", "teacher")
        self.students = [first] + [make_user(db, f"pupil{n}") for n in range(1, members)]
        self.group = create_group(client, self.teacher)
        for user in self.students:
            self.join(user, self.teacher, self.group)
        self.keys = {t.id: t.correct_answer for t in db.query(Task).all()}

    def join(self, user, teacher, group):
        response = accept(self.client, user, invite(self.client, teacher, group)["code"])
        assert response.status_code == 200, response.text

    def topic(self, code=CODE):
        return str(self.db.query(Skill.id).filter(Skill.code == code).scalar())

    def assign(self, *to, code=CODE, teacher=None, group=None, **extra):
        body = {"content_type": "topic", "content_id": self.topic(code), **extra}
        if to:
            body["student_ids"] = [u.id for u in to]
        return self.client.post(f"/api/teacher/groups/{group or self.group}/assignments",
                                json=body, headers=auth(teacher or self.teacher))

    def detail(self, group=None, teacher=None):
        return self.client.get(f"/api/teacher/groups/{group or self.group}", headers=auth(teacher or self.teacher)).json()

    def states(self, index=0):
        return {s["username"]: s["state"] for s in self.detail()["assignments"][index]["students"]}

    def mine(self, user):
        return self.client.get("/api/learning/assignments", headers=auth(user)).json()

    def pilot(self, user, code=CODE):
        skills = self.client.get("/api/learning/pilot", headers=auth(user)).json()["skills"]
        return next(s for s in skills if s["code"] == code)

    def diagnose(self, user, code=CODE):
        url = f"/gamification/skills/{self.topic(code)}/diagnostic"
        data = self.client.get(url, headers=auth(user)).json()
        self.client.post(f"/gamification/diagnostics/{data['id']}/submit", headers=auth(user), json={
            "answers": [{"task_id": t["id"], "answer": self.keys[t["id"]]} for t in data["tasks"]]})

    def solve(self, user, name, correct=True, code=CODE):
        group_id = self.pilot(user, code)[name]["group_id"]
        for (task_id,) in self.db.query(Task.id).filter(Task.task_group_id == group_id).order_by(Task.id).all():
            sent = self.client.post("/gamification/submit-answer", headers=auth(user), json={
                "task_id": task_id, "answer": self.keys[task_id] if correct else "нет"})
            assert sent.status_code == 200, sent.text

    def statuses(self, user):
        return {s["key"]: (s["status"], s["content"]["retry"]) for s in self.mine(user)[0]["stages"]}


@pytest.fixture
def world(client, db, student):
    return World(client, db, student)


def test_teacher_picks_a_topic_of_the_catalog(world):
    items = world.client.get("/api/teacher/catalog", headers=auth(world.teacher)).json()
    topic = next(i for i in items if i["content_type"] == "topic" and i["content_id"] == world.topic())
    assert topic["title"] and topic["section"]
    assert world.assign(code=CODE).status_code == 201
    assert world.assign().status_code == 409
    bad = {"content_type": "topic", "content_id": "999999"}
    url = f"/api/teacher/groups/{world.group}/assignments"
    assert world.client.post(url, json=bad, headers=auth(world.teacher)).status_code == 404


def test_the_whole_way_from_assignment_to_done_with_a_retake(world):
    first, second = world.students
    due = (datetime.utcnow() + timedelta(days=7)).isoformat()
    assert world.assign(due_at=due, note="К пятнице").status_code == 201
    card = world.mine(first)[0]
    assert card["teacher"] == "prof" and card["due_at"] and card["note"] == "К пятнице"
    assert card["status"] == "active" and card["state"] == "not_started"
    assert world.statuses(first) == {"diagnostic": ("available", False), "practice": ("locked", False),
                                     "recheck": ("locked", False)}

    world.diagnose(first)
    assert world.states() == {"newbie": "in_progress", "pupil1": "not_started"}
    world.solve(first, "practice")
    assert world.statuses(first)["recheck"] == ("available", False)

    world.solve(first, "recheck", correct=False)
    assert world.states()["newbie"] == "failed"
    assert world.statuses(first) == {"diagnostic": ("done", False), "practice": ("available", True),
                                     "recheck": ("locked", True)}
    world.solve(first, "practice")
    assert world.statuses(first)["recheck"] == ("available", True)
    world.solve(first, "recheck")

    card = world.mine(first)[0]
    assert card["status"] == "completed" and card["done_count"] == 3 and card["completed_at"]
    detail = world.detail()
    (entry,) = detail["assignments"]
    assert entry["completed"] == 1 and entry["recipients"] == 2 and entry["personal"] is False
    assert {m["username"]: m["assignments_done"] for m in detail["members"]} == {"newbie": 1, "pupil1": 0}
    assert "@" not in str(detail["assignments"])
    # Отметок о выполнении нет: всё выводится из попыток.
    assert world.db.query(AssignmentProgress).count() == 0


def test_a_topic_passed_earlier_is_already_done_and_assigned_work_leaves_the_plan(world):
    first, second = world.students
    enable(world.db, "onboarding")
    goal = {"motive": "topic", "result": "check", "skill_ids": [int(world.topic())], "level": "beginner",
            "daily_minutes": 20}
    header = auth(second)
    assert world.client.put("/api/onboarding", headers=header, json=goal).status_code == 200
    world.diagnose(second)
    before = world.client.get("/api/onboarding", headers=header).json()["plan"]["total_minutes"]

    world.diagnose(first)
    world.solve(first, "practice")
    world.solve(first, "recheck")
    assert world.assign().status_code == 201
    assert world.states() == {"newbie": "completed", "pupil1": "in_progress"}  # прошёл только диагностику

    world.solve(second, "practice")
    world.solve(second, "recheck")
    after = world.client.get("/api/onboarding", headers=header).json()["plan"]
    assert before > 0 and after["total_minutes"] == 0
    assert world.states()["pupil1"] == "completed"


def test_single_students_get_it_and_only_they(world):
    first, second = world.students
    assert world.assign(first).status_code == 201
    assert world.mine(second) == [] and world.mine(first)[0]["teacher"] == "prof"
    (entry,) = world.detail()["assignments"]
    assert entry["personal"] is True and [s["username"] for s in entry["students"]] == ["newbie"]
    assert entry["recipients"] == 1 and entry["own"] is True
    assert {m["username"]: m["assignments_total"] for m in world.detail()["members"]} == {"newbie": 1, "pupil1": 0}
    assert world.client.get("/api/teacher/groups", headers=auth(world.teacher)).json()[0]["active_assignments"] == 1
    assert world.assign(first).status_code == 409
    assert world.assign(first, second).status_code == 201  # новый получатель добавляется, старый не дублируется
    assert world.db.query(Assignment).filter(Assignment.target_type == "user").count() == 2


def test_whole_group_assignment_blocks_a_personal_double(world):
    assert world.assign().status_code == 201
    assert world.assign(world.students[0]).status_code == 409


def test_a_batch_is_withdrawn_at_once(world):
    first, second = world.students
    assert world.assign(first, second).status_code == 201
    (entry,) = world.detail()["assignments"]
    url = f"/api/teacher/groups/{world.group}/assignments/{entry['id']}/withdraw"
    assert world.client.post(url, headers=auth(world.teacher)).status_code == 200
    assert world.detail()["assignments"] == [] and world.mine(first) == [] and world.mine(second) == []


def test_strangers_cannot_be_targeted_or_withdrawn(world):
    outsider = make_user(world.db, "outsider")
    foreign = make_user(world.db, "other_prof", "teacher")
    foreign_group = create_group(world.client, foreign, "Чужая")
    assert world.assign(outsider).status_code == 404
    assert world.assign(world.students[0], teacher=foreign, group=foreign_group).status_code == 404
    assert world.assign(world.students[0], teacher=foreign).status_code == 404
    assert world.assign(world.students[0]).status_code == 201
    assignment = world.detail()["assignments"][0]["id"]
    url = f"/api/teacher/groups/{foreign_group}/assignments/{assignment}/withdraw"
    assert world.client.post(url, headers=auth(foreign)).status_code == 404
    assert world.mine(world.students[0])
    body = {"content_type": "game", "content_id": "number-line", "student_ids": [world.students[0].id]}
    own = f"/api/teacher/groups/{world.group}/assignments"
    assert world.client.post(own, json=body, headers=auth(world.teacher)).status_code == 422


def test_personal_assignment_lives_with_membership(world):
    first, second = world.students
    assert world.assign(first, second).status_code == 201
    # Исключение из группы и выход скрывают личное задание.
    assert world.client.delete(f"/api/teacher/groups/{world.group}/members/{first.id}",
                               headers=auth(world.teacher)).status_code == 200
    assert world.mine(first) == []
    assert [s["username"] for s in world.detail()["assignments"][0]["students"]] == ["pupil1"]
    assert world.client.post("/api/account/group/leave", headers=auth(second)).status_code == 200
    assert world.mine(second) == [] and world.detail()["assignments"] == []

    # Вернулся — задание снова видно; архив скрывает, восстановление возвращает.
    world.join(second, world.teacher, world.group)
    assert len(world.mine(second)) == 1
    base = f"/api/teacher/groups/{world.group}"
    world.client.post(f"{base}/archive", headers=auth(world.teacher))
    assert world.mine(second) == []
    assert world.assign(second).status_code == 409
    world.client.post(f"{base}/restore", headers=auth(world.teacher))
    assert len(world.mine(second)) == 1


def test_a_new_teacher_is_not_blocked_by_the_former_one(world):
    first = world.students[0]
    assert world.assign(first).status_code == 201
    newcomer = make_user(world.db, "new_prof", "teacher")
    group = create_group(world.client, newcomer, "Новая")
    assert world.client.post("/api/account/group/leave", headers=auth(first)).status_code == 200
    world.join(first, newcomer, group)
    assert world.mine(first) == []
    assert world.assign(first, teacher=newcomer, group=group).status_code == 201
    assert [a["teacher"] for a in world.mine(first)] == ["new_prof"]


def test_university_assigns_to_the_group_and_sees_no_names(world):
    from app.models import Organization, OrganizationTeacher
    representative = make_user(world.db, "uni", "university")
    organization = Organization(name="Вуз", representative_user_id=representative.id)
    world.db.add(organization)
    world.db.commit()
    world.db.add(OrganizationTeacher(organization_id=organization.id, teacher_user_id=world.teacher.id))
    world.db.commit()
    base = f"/api/university/groups/{world.group}"
    header = auth(representative)
    body = {"content_type": "topic", "content_id": world.topic()}
    refused = world.client.post(f"{base}/assignments", headers=header,
                                json={**body, "student_ids": [world.students[0].id]})
    assert refused.status_code == 422
    assert world.assign(world.students[0], code=OTHER_CODE).status_code == 201
    personal = world.detail()["assignments"][0]["id"]
    response = world.client.post(f"{base}/assignments", headers=header, json=body)
    assert response.status_code == 201, response.text
    (entry,) = response.json()["assignments"]  # личные задания преподавателя вузу не видны
    assert "students" not in entry and entry["recipients"] == 2 and entry["completed"] == 0
    assert "newbie" not in response.text and response.json()["active_assignments"] == 1
    assert world.client.post(f"{base}/assignments/{personal}/withdraw", headers=header).status_code == 404


def test_a_topic_taken_down_is_unavailable_but_done_work_stays(world):
    first, second = world.students
    assert world.assign().status_code == 201
    world.diagnose(first)
    world.solve(first, "practice")
    world.solve(first, "recheck")
    world.db.query(CatalogSkill).filter(CatalogSkill.skill_id == int(world.topic())).update({"published_at": None})
    world.db.commit()
    assert world.mine(first)[0]["status"] == "completed"
    card = world.mine(second)[0]
    assert card["status"] == "unavailable" and card["problem"]["code"] == "topic_unavailable"
    assert world.states() == {"newbie": "completed", "pupil1": "unavailable"}
    assert world.assign(second).status_code == 404

    # Набор проверки пропал совсем: не «выполнено всеми» и не ошибка сервера.
    world.db.query(CatalogSkill).filter(CatalogSkill.skill_id == int(world.topic())).update({"recheck_group_id": None})
    world.db.commit()
    assert world.mine(first)[0]["status"] == "unavailable"
    assert world.detail()["assignments"][0]["completed"] == 0


def test_lessons_open_with_teacher_accounts_alone(world):
    first = world.students[0]
    assert world.client.get("/api/learning/pilot", headers=auth(first)).status_code == 200
    sent = world.client.post("/api/learning/lesson-time", headers=auth(first), json={
        "visit_id": "visit-teacher1", "skill_id": int(world.topic()), "step": "practice", "active_ms": 1000})
    assert sent.status_code == 200


def test_staff_see_topic_assignments(world, admin):
    from tests.conftest import authorization_header
    first = world.students[0]
    assert world.assign().status_code == 201
    world.diagnose(first)
    world.solve(first, "practice")
    world.solve(first, "recheck")
    header = authorization_header(admin)
    (row,) = world.client.get("/admin/learning/assignments", headers=header).json()
    assert row["content_type"] == "topic" and row["completed"] == 1 and row["recipients"] == 2
    detail = world.client.get(f"/admin/learning/assignments/{row['id']}", headers=header).json()
    assert sorted(s["progress"]["status"] for s in detail["students"]) == ["active", "completed"]
    profile = world.client.get(f"/admin/learning/students/{first.id}", headers=header)
    assert profile.status_code == 200, profile.text


def test_a_withdrawn_batch_does_not_come_back_after_leaving_and_rejoining(world):
    first, second = world.students
    assert world.assign(first, second).status_code == 201
    assert world.client.post("/api/account/group/leave", headers=auth(first)).status_code == 200
    entry = world.detail()["assignments"][0]
    url = f"/api/teacher/groups/{world.group}/assignments/{entry['id']}/withdraw"
    assert world.client.post(url, headers=auth(world.teacher)).status_code == 200
    world.join(first, world.teacher, world.group)
    assert world.mine(first) == [] and world.mine(second) == []


def test_withdrawing_in_one_group_keeps_a_student_who_moved_to_another(world):
    first, second = world.students
    assert world.assign(first, second).status_code == 201
    group = create_group(world.client, world.teacher, "Вторая")
    assert world.client.post("/api/account/group/leave", headers=auth(first)).status_code == 200
    world.join(first, world.teacher, group)
    (entry,) = world.detail()["assignments"]
    url = f"/api/teacher/groups/{world.group}/assignments/{entry['id']}/withdraw"
    assert world.client.post(url, headers=auth(world.teacher)).status_code == 200
    assert world.mine(second) == [] and len(world.mine(first)) == 1
    assert len(world.detail(group)["assignments"]) == 1


def test_switching_the_cabinets_off_hides_topics(world):
    first, second = world.students
    assert world.assign(first).status_code == 201
    assert world.assign(code=OTHER_CODE).status_code == 201
    world.db.query(FeatureFlag).filter(FeatureFlag.key == "teacher_accounts").update({"enabled": False})
    world.db.commit()
    feature_flags.invalidate()
    assert world.mine(first) == [] and world.mine(second) == []


def test_a_game_result_does_not_touch_topic_assignments(world):
    first = world.students[0]
    assert world.assign().status_code == 201
    topic = world.detail()["assignments"][0]["id"]
    assert assign(world.client, world.teacher, world.group).status_code == 201
    game = next(a["id"] for a in world.detail()["assignments"] if a["content_type"] == "game")

    def play(**context):
        response = world.client.post("/api/games/progress", headers=auth(first),
                                     json={"game_id": GAME, "level_id": "l1", "stars": 3, **context})
        assert response.status_code == 200, response.text
        return response.json().get("assignment")

    assert play() is None
    assert play(assignment_id=topic, stage_key="practice") == {"recorded": False, "reason": "stage_mismatch"}
    assert play(assignment_id=game) == {"recorded": True, "completed": True}
    assert [row.assignment_id for row in world.db.query(AssignmentProgress)] == [game]
    assert {a["content_type"]: a["status"] for a in world.mine(first)} == {"topic": "active", "game": "completed"}


def test_queries_do_not_grow_with_the_group(client, db, student):
    world = World(client, db, student, members=3)
    assert world.assign().status_code == 201

    def count(path, user):
        seen = []
        engine = db.get_bind()
        listener = lambda *args: seen.append(args[2])  # noqa: E731
        event.listen(engine, "before_cursor_execute", listener)
        try:
            assert world.client.get(path, headers=auth(user)).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", listener)
        return [s for s in seen if "attempts" in s]

    path = f"/api/teacher/groups/{world.group}"
    few = len(count(path, world.teacher))
    for number in range(3, 9):
        world.join(make_user(db, f"pupil{number}"), world.teacher, world.group)
    assert len(world.detail()["members"]) == 9
    assert len(count(path, world.teacher)) == few > 0
