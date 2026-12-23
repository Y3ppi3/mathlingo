"""Онбординг: мотивы и диагностика меняют план; расчёт без дублей; доступ по флагу."""
import json
from datetime import date, timedelta

import pytest

from app.models import FeatureFlag, LearnerProfile
from app.services import feature_flags, onboarding
from app.services.pilot import pack_paths
from tests.test_pilot_content import loader
from tests.test_roles import auth, make_user

TODAY = date(2027, 3, 1)


def skill(skill_id, correct=3, total=3, subject=1, practice=(120, 120, 120, 120), recheck=(120, 120, 120),
          practice_done=False, recheck_done=False, passed=None, requires=(), done=True):
    return {
        "skill_id": skill_id, "subject_id": subject, "subject_name": f"Раздел {subject}", "name": f"Навык {skill_id}",
        "prerequisites": ["предпосылка"], "requires": list(requires),
        "diagnostic": {"done": done, "correct": correct if done else 0, "total": total},
        "practice": {"done": practice_done, "seconds": [] if practice_done else list(practice)},
        "recheck": {"done": recheck_done, "passed": passed, "seconds": [] if recheck_done else list(recheck)},
    }


def profile(motive="semester", level="beginner", daily=10, deadline=None, result=None):
    return {"motive": motive, "level": level, "daily_minutes": daily, "deadline": deadline, "result": result,
            "subject_id": None, "skill_ids": []}


def lessons(plan):
    return [(l["skill_id"], l["kind"]) for day in plan["week"] for l in day["lessons"]]


def order(plan):
    return list(dict.fromkeys(lessons(plan)))


def test_each_motive_changes_the_plan():
    skills = [skill(1, correct=3), skill(2, correct=1)]
    later = TODAY + timedelta(days=5)
    semester = onboarding.build_plan(profile("semester"), skills, TODAY)
    gaps = onboarding.build_plan(profile("gaps"), skills, TODAY)
    exam = onboarding.build_plan(profile("exam", deadline=later), skills, TODAY)
    topic = onboarding.build_plan(profile("topic", result="practice"), skills[:1], TODAY)
    interest = onboarding.build_plan(profile("interest"), skills, TODAY)

    assert order(semester) == [(1, "practice"), (1, "recheck"), (2, "practice"), (2, "recheck")]
    assert order(gaps) == [(2, "practice"), (2, "recheck"), (1, "practice"), (1, "recheck")]
    assert [kind for _, kind in order(exam)] == ["practice", "practice", "recheck", "recheck"]
    assert order(topic) == [(1, "practice")]
    assert order(interest) == [(1, "practice"), (1, "recheck")] and interest["later"] == ["Навык 2"]


def test_diagnostic_and_level_decide_whether_practice_is_needed():
    perfect, one_error = [skill(1, correct=3)], [skill(1, correct=2)]
    for level, skills, skipped in (("beginner", perfect, False), ("intermediate", perfect, True),
                                   ("intermediate", one_error, False), ("confident", one_error, True)):
        plan = onboarding.build_plan(profile(level=level), skills, TODAY)
        assert (order(plan) == [(1, "recheck")]) is skipped, level
        assert plan["next"]["skip_practice"] is skipped
        assert plan["skills"][0]["practice_skipped"] is skipped
    # «Только научиться решать»: без проверки практику не пропускают — иначе нечего делать.
    plan = onboarding.build_plan(profile("topic", level="confident", result="practice"), perfect, TODAY)
    assert order(plan) == [(1, "practice")]
    # Ошибка в диагностике показывает, что повторить.
    assert onboarding.build_plan(profile(), one_error, TODAY)["skills"][0]["review"] == ["предпосылка"]


def test_days_respect_daily_minutes_and_deadline_conflict_shows_both_options():
    skills = [skill(1), skill(2)]
    plan = onboarding.build_plan(profile(daily=10), skills, TODAY)
    assert all(day["minutes"] <= 10 for day in plan["week"])
    assert plan["total_minutes"] == 28 and plan["conflict"] is None
    assert plan["finish_date"] == (TODAY + timedelta(days=2)).isoformat()

    tight = onboarding.build_plan(profile(daily=5, deadline=TODAY + timedelta(days=1)), skills, TODAY)
    needed = tight["conflict"]["minutes_needed"]
    assert needed > 5 and tight["finish_date"] > tight["conflict"]["deadline"]
    fits = onboarding.build_plan(profile(daily=needed, deadline=TODAY + timedelta(days=1)), skills, TODAY)
    assert fits["conflict"] is None and fits["finish_date"] <= (TODAY + timedelta(days=1)).isoformat()


def test_deadline_day_is_a_study_day_except_for_exams():
    skills, tomorrow = [skill(1)], TODAY + timedelta(days=1)
    # 14 минут при 10 в день — два дня: для срока «к завтра» это вовремя, для экзамена завтра — нет.
    assert onboarding.build_plan(profile(deadline=tomorrow), skills, TODAY)["conflict"] is None
    assert onboarding.build_plan(profile("exam", deadline=tomorrow), skills, TODAY)["conflict"]["minutes_needed"] > 10


def test_separate_check_day_never_invents_a_conflict():
    plan = onboarding.build_plan(profile("exam", deadline=TODAY + timedelta(days=3)), [skill(1), skill(2)], TODAY)
    assert plan["conflict"] is None


@pytest.mark.parametrize("motive", ["exam", "semester", "gaps"])
@pytest.mark.parametrize("days", [1, 2, 3, 4, 6])
def test_suggested_minutes_remove_the_conflict(motive, days):
    skills = [skill(1), skill(2), skill(3, practice=(300, 60, 200), recheck=(400, 90))]
    deadline = TODAY + timedelta(days=days)
    plan = onboarding.build_plan(profile(motive, daily=5, deadline=deadline), skills, TODAY)
    if plan["conflict"]:
        fixed = onboarding.build_plan(
            profile(motive, daily=plan["conflict"]["minutes_needed"], deadline=deadline), skills, TODAY)
        assert fixed["conflict"] is None


def test_past_deadline_is_reported_and_ignored():
    plan = onboarding.build_plan(profile("exam", deadline=TODAY - timedelta(days=1)), [skill(1)], TODAY)
    assert plan["deadline_passed"] is True and plan["conflict"] is None and plan["week"]


def test_exam_plan_is_spread_up_to_the_date():
    plan = onboarding.build_plan(profile("exam", daily=45, deadline=TODAY + timedelta(days=5)), [skill(1)], TODAY)
    assert [(d["date"], d["lessons"][0]["kind"]) for d in plan["week"]] == [
        ("2027-03-01", "practice"), ("2027-03-05", "recheck")]


def test_done_work_leaves_the_plan_and_failed_check_is_shown():
    failed = {**skill(1, practice_done=True, recheck_done=True, passed=False), "retry": {
        "failed": {"correct": 1, "total": 3}, "practice": {"done": False, "seconds": [120]},
        "recheck": {"done": False, "passed": None, "seconds": [120]}}}
    skills = [failed, skill(2, practice_done=True, recheck_done=True, passed=True)]
    plan = onboarding.build_plan(profile(), skills, TODAY)
    assert (plan["next"]["skill_id"], plan["next"]["kind"], plan["next"]["retry"]) == (1, "practice", True)
    assert [s["status"] for s in plan["skills"]] == ["not_passed", "passed"]
    assert plan["skills"][0]["check"] == {"correct": 1, "total": 3} and plan["skills"][1]["check"] is None


# ---------------------------------------------------------------------------- API

def enable(db, *keys):
    for key in keys:
        db.add(FeatureFlag(key=key, enabled=True))
    db.commit()
    feature_flags.invalidate()


def body(**extra):
    return {"motive": "gaps", "level": "beginner", "daily_minutes": 20, **extra}


@pytest.fixture
def student(db):
    for path in pack_paths():
        loader.load(db, json.loads(path.read_text(encoding="utf-8")))
    db.commit()
    return make_user(db, "newbie")


def test_off_by_default_and_profile_table_untouched(client, db, student):
    header = auth(student)
    assert client.get("/api/onboarding", headers=header).status_code == 404
    assert client.put("/api/onboarding", headers=header, json=body()).status_code == 404
    assert client.get("/api/learning/pilot", headers=header).status_code == 404


def test_goal_diagnostic_plan_and_repeat_save(client, db, student):
    enable(db, "onboarding")
    header = auth(student)
    start = client.get("/api/onboarding", headers=header).json()
    assert start["eligible"] and start["profile"] is None and len(start["catalog"]) == 4
    skills = [k["skill_id"] for s in start["catalog"] for k in s["skills"]]
    assert len(skills) == 8

    saved = client.put("/api/onboarding", headers=header, json=body()).json()
    assert [p["skill_id"] for p in saved["pending"]] == skills and saved["plan"] is None
    client.put("/api/onboarding", headers=header, json=body(daily_minutes=30))
    assert db.query(LearnerProfile).count() == 1

    for pending in saved["pending"]:
        data = client.get(f"/gamification/skills/{pending['skill_id']}/diagnostic", headers=header).json()
        sent = client.post(f"/gamification/diagnostics/{data['id']}/submit", headers=header, json={
            "answers": [{"task_id": t["id"], "answer": "-1000", "time_spent_ms": 1000} for t in data["tasks"]]})
        assert sent.status_code == 200, sent.text
    view = client.get("/api/onboarding", headers=header).json()
    assert view["pending"] == [] and view["plan"]["next"]["kind"] == "practice"
    # Занятие из плана открывается и без пилотного флага.
    assert client.get("/api/learning/pilot", headers=header).status_code == 200
    again = client.get("/api/onboarding", headers=header).json()
    assert again["plan"] == view["plan"]


@pytest.mark.parametrize("change,code", [
    ({"motive": "exam"}, "deadline_required"),
    ({"motive": "exam", "deadline": "2000-01-01"}, "bad_deadline"),
    ({"motive": "topic"}, "result_required"),
    ({"motive": "semester"}, "bad_subject"),
    ({"motive": "topic", "result": "check", "skill_ids": [999999]}, "bad_skills"),
])
def test_incomplete_goal_is_rejected(client, db, student, change, code):
    enable(db, "onboarding")
    response = client.put("/api/onboarding", headers=auth(student), json=body(**change))
    assert response.status_code == 422 and response.json()["detail"]["code"] == code, response.text
    assert db.query(LearnerProfile).count() == 0


def test_no_published_sets_still_saves_the_goal(client, db):
    enable(db, "onboarding")
    header = auth(make_user(db, "early"))
    view = client.put("/api/onboarding", headers=header, json=body()).json()
    assert view["catalog"] == [] and view["profile"]["motive"] == "gaps" and view["plan"] is None


def test_staff_roles_of_platform_are_not_onboarded(client, db, student):
    from app.models import UserRole
    enable(db, "onboarding")
    db.add(UserRole(user_id=student.id, role="teacher"))
    db.commit()
    header = auth(student)
    assert client.get("/api/onboarding", headers=header).json()["eligible"] is False
    assert client.put("/api/onboarding", headers=header, json=body()).status_code == 403
