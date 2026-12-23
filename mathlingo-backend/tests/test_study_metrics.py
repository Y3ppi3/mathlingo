"""Измерение результата (ВКР-10): время занятий и сравнение с ИИ и без него."""
from datetime import datetime, timedelta

import pytest

from app.models import Attempt, LessonVisit, Task
from app.services import lesson_time, study_metrics
from app.services.study_metrics import Journey, MIN_GROUP, compare
from tests.conftest import authorization_header
from tests.test_living_plan import Learner
from tests.test_onboarding import student  # noqa: F401 — фикстура
from tests.test_roles import auth, make_user

CODE = "power_rule"


def send(learner, step, active_ms, visit="visit-0001", skill_id=None):
    return learner.client.post("/api/learning/lesson-time", headers=learner.header, json={
        "visit_id": visit, "skill_id": skill_id or learner.skill_id(CODE), "step": step, "active_ms": active_ms})


def age(db, visit, seconds):
    """Как будто визит начался на столько секунд раньше."""
    row = db.query(LessonVisit).filter(LessonVisit.visit_id == visit).one()
    row.started_at -= timedelta(seconds=seconds)
    db.commit()


# ---------------------------------------------------------------------------- приём времени

def test_time_only_grows_and_never_outruns_the_clock(client, db, student):
    learner = Learner(client, db, student)
    assert send(learner, "practice", 15_000).json() == {"active_ms": 15_000}
    # Повтор и отставшая отправка ничего не меняют.
    assert send(learner, "practice", 15_000).json() == {"active_ms": 15_000}
    assert send(learner, "practice", 9_000).json() == {"active_ms": 15_000}
    # Больше прошедшего по часам сервера не засчитывается.
    assert 15_000 <= send(learner, "practice", 3_600_000).json()["active_ms"] <= 25_000
    age(db, "visit-0001", 600)
    assert send(learner, "practice", 500_000).json() == {"active_ms": 500_000}
    assert db.query(LessonVisit).count() == 1
    row = db.query(LessonVisit).one()
    assert row.ai_available is False and row.ai_used is False


def test_first_report_is_limited_and_a_visit_keeps_its_lesson(client, db, student):
    learner = Learner(client, db, student)
    assert send(learner, "practice", 3_600_000).json() == {"active_ms": lesson_time.FIRST_REPORT_MS}
    assert send(learner, "recheck", 70_000).status_code == 409
    assert send(learner, "practice", 1_000, visit="visit-0002", skill_id=999_999).status_code == 404
    assert send(learner, "exam", 1_000).status_code == 422
    assert send(learner, "practice", -1).status_code == 422
    assert client.post("/api/learning/lesson-time", headers=learner.header, json={
        "visit_id": "visit-0003", "skill_id": learner.skill_id(CODE), "step": "practice", "active_ms": 1,
        "ai_used": True}).status_code == 422  # отметки об ИИ клиент не задаёт
    assert db.query(LessonVisit).count() == 1


def test_nothing_is_collected_while_the_features_are_off(client, db, student):
    learner = Learner(client, db, student)
    skill_id = learner.skill_id(CODE)
    from app.models import FeatureFlag
    from app.services import feature_flags
    db.query(FeatureFlag).delete()
    db.commit()
    feature_flags.invalidate()
    assert send(learner, "practice", 1_000, skill_id=skill_id).status_code in (403, 404)
    assert db.query(LessonVisit).count() == 0


def test_visits_go_away_with_the_account(client, db, student):
    learner = Learner(client, db, student)
    send(learner, "practice", 1_000)
    constraint = next(f for f in LessonVisit.__table__.foreign_keys if f.parent.name == "user_id")
    assert constraint.ondelete == "CASCADE"


# ---------------------------------------------------------------------------- путь ученика

def visit_step(learner, db, step, seconds, visit, solve):
    """Занятие с измеренным временем: визит начат, задания решены, время дослано."""
    # Всё прежнее — в прошлое, иначе в тесте занятия окажутся одновременными.
    past = timedelta(seconds=seconds + 120)
    for row in db.query(Attempt):
        row.created_at -= past
    for row in db.query(LessonVisit):
        row.started_at -= past
    db.commit()
    started = send(learner, step, 0, visit=visit)
    assert started.status_code == 200, started.text
    age(db, visit, seconds)
    result = solve()
    assert send(learner, step, seconds * 1000, visit=visit).json() == {"active_ms": seconds * 1000}
    return result


def journey_of(db, learner):
    from app.services import catalog
    skill_id = learner.skill_id(CODE)
    entry = next(e for s, _, e, _ in catalog.available(db) if s.id == skill_id)
    return study_metrics.journeys(db, skill_id, entry)


def test_time_to_goal_includes_the_retake_and_nothing_after_it(client, db, student):
    learner = Learner(client, db, student)
    learner.goal(CODE, level="intermediate")
    visit_step(learner, db, "diagnostic", 100, "v-diagnostic", lambda: learner.diagnose(CODE))
    visit_step(learner, db, "practice", 200, "v-practice1", lambda: learner.solve(CODE, "practice"))
    visit_step(learner, db, "recheck", 50, "v-recheck01", lambda: learner.solve(CODE, "recheck", correct=False))

    (journey,), excluded = journey_of(db, learner)
    assert journey.days is None and journey.seconds == 350 and excluded == {"untracked": 0, "mixed_access": 0}

    visit_step(learner, db, "practice", 40, "v-practice2", lambda: learner.solve(CODE, "practice"))
    visit_step(learner, db, "recheck", 30, "v-recheck02", lambda: learner.solve(CODE, "recheck"))
    (journey,), _ = journey_of(db, learner)
    assert journey.days == 1 and journey.seconds == 420
    assert journey.start == (3, 3, "intermediate") and journey.ai_available is False
    # Время первого прохождения шага — без повторных кругов.
    assert journey.steps == {"diagnostic": 100, "practice": 200, "recheck": 50}

    # Повторное занятие после сданной проверки к цели не относится.
    later = datetime.utcnow() + timedelta(hours=1)
    lesson_time.record(db, student, "v-later-01", learner.skill_id(CODE), "practice", 60_000, now=later)
    assert journey_of(db, learner)[0][0].seconds == 420


def test_lessons_begun_before_measuring_are_left_out(client, db, student):
    learner = Learner(client, db, student)
    learner.goal(CODE)
    learner.diagnose(CODE)
    for attempt in db.query(Attempt).filter(Attempt.user_id == student.id):
        attempt.created_at -= timedelta(days=3)  # диагностика прошла, когда время ещё не собирали
    db.commit()
    visit_step(learner, db, "practice", 100, "v-practice1", lambda: learner.solve(CODE, "practice"))
    rows, excluded = journey_of(db, learner)
    assert rows == [] and excluded["untracked"] == 1


def give_ai(db, *visits):
    db.query(LessonVisit).filter(LessonVisit.visit_id.in_(visits)).update(
        {"ai_available": True}, synchronize_session=False)
    db.commit()


def test_payment_after_the_diagnostic_puts_the_learner_in_the_ai_group(client, db, student):
    learner = Learner(client, db, student)
    visit_step(learner, db, "diagnostic", 60, "v-diagnostic", lambda: learner.diagnose(CODE))
    visit_step(learner, db, "practice", 60, "v-practice1", lambda: learner.solve(CODE, "practice"))
    give_ai(db, "v-practice1")
    (journey,), excluded = journey_of(db, learner)
    assert journey.ai_available is True and journey.seconds == 120 and excluded["mixed_access"] == 0


def test_a_change_of_ai_access_between_practice_visits_is_left_out(client, db, student):
    learner = Learner(client, db, student)
    visit_step(learner, db, "diagnostic", 60, "v-diagnostic", lambda: learner.diagnose(CODE))
    visit_step(learner, db, "practice", 60, "v-practice1", lambda: learner.solve(CODE, "practice"))
    visit_step(learner, db, "practice", 60, "v-practice2", lambda: None)
    give_ai(db, "v-practice2")
    rows, excluded = journey_of(db, learner)
    assert rows == [] and excluded["mixed_access"] == 1


def test_teacher_accounts_are_not_measured(client, db, student):
    teacher = make_user(db, "teacher1", "teacher")
    learner = Learner(client, db, teacher)
    visit_step(learner, db, "diagnostic", 60, "v-diagnostic", lambda: learner.diagnose(CODE))
    assert journey_of(db, learner) == ([], {"untracked": 0, "mixed_access": 0})


# ---------------------------------------------------------------------------- сравнение

def person(ai, minutes, reached=True, start=(1, 3, "beginner")):
    return Journey(start=start, ai_available=ai, ai_used=ai, seconds=minutes * 60, days=2 if reached else None)


def test_small_groups_give_no_percentage():
    result = compare([person(False, 20) for _ in range(MIN_GROUP - 1)] + [person(True, 10) for _ in range(MIN_GROUP)])
    assert result["saved_percent"] is None
    assert result["without_ai"] == {"started": 9, "reached": 9, "ai_used": 0, "median_minutes": None, "median_days": None}
    assert result["with_ai"]["median_minutes"] == 10
    assert compare([])["saved_percent"] is None


def test_only_learners_with_the_same_start_are_compared():
    strong = (3, 3, "confident")
    rows = [person(False, 20) for _ in range(MIN_GROUP)] + [person(True, 17) for _ in range(MIN_GROUP)]
    assert compare(rows)["saved_percent"] == 15.0
    # Сильные ученики только с ИИ: пары им нет, разница не меняется.
    mixed = compare(rows + [person(True, 2, start=strong) for _ in range(30)])
    assert mixed["saved_percent"] == 15.0 and mixed["matched_with_ai"] == MIN_GROUP
    assert mixed["with_ai"]["median_minutes"] == 2  # общая медиана без сопоставления — другое число
    assert [s["correct"] for s in mixed["strata"]] == [1, 3]
    # Без общего старта сравнивать нечего.
    apart = compare([person(False, 20) for _ in range(MIN_GROUP)] + [person(True, 2, start=strong) for _ in range(MIN_GROUP)])
    assert apart["saved_percent"] is None and apart["matched_with_ai"] == 0


def test_learners_who_did_not_finish_stay_visible():
    rows = [person(False, 20) for _ in range(MIN_GROUP)] + [person(False, 90, reached=False) for _ in range(7)]
    arm = compare(rows)["without_ai"]
    assert arm["started"] == MIN_GROUP + 7 and arm["reached"] == MIN_GROUP and arm["median_minutes"] == 20


# ---------------------------------------------------------------------------- отчёт

def test_report_shows_totals_and_estimates_without_names(client, db, student, admin, content_manager_admin, teacher_admin):
    learner = Learner(client, db, student)  # фикстура student заодно загружает темы
    for number in range(MIN_GROUP):
        if number:
            learner.header = auth(make_user(db, f"learner{number}"))
        visit_step(learner, db, "diagnostic", 90, f"v-diag-{number:04}", lambda: learner.diagnose(CODE))
        visit_step(learner, db, "practice", 300, f"v-prac-{number:04}", lambda: learner.solve(CODE, "practice"))
        visit_step(learner, db, "recheck", 60, f"v-chek-{number:04}", lambda: learner.solve(CODE, "recheck"))

    for staff in (admin, content_manager_admin):
        response = client.get("/admin/learning/study-metrics", headers=authorization_header(staff))
        assert response.status_code == 200, response.text
    report = response.json()
    (topic,) = report["topics"]
    assert topic["without_ai"]["reached"] == MIN_GROUP and topic["without_ai"]["median_minutes"] == 7.5
    assert topic["with_ai"]["started"] == 0 and topic["saved_percent"] is None
    practice = next(e for e in report["estimates"] if e["step"] == "practice")
    assert practice["learners"] == MIN_GROUP and practice["measured_minutes"] == 5.0
    # Оценка каталога — сумма по заданиям шага, отношение — измеренное к ней.
    ids = [a.content_id for a in db.query(Attempt).filter(Attempt.content_type == "task")]
    group = next(g for (g,) in db.query(Task.task_group_id).filter(Task.id.in_(ids)).order_by(Task.task_group_id))
    seconds = sum(s for (s,) in db.query(Task.estimated_time_seconds).filter(Task.task_group_id == group))
    assert practice["estimate_minutes"] == round(seconds / 60, 1) and practice["ratio"] == round(300 / seconds, 2)
    assert "learner1" not in response.text and "@" not in response.text

    assert client.get("/admin/learning/study-metrics", headers=authorization_header(teacher_admin)).status_code == 403
    assert client.get("/admin/learning/study-metrics").status_code == 401
    assert client.get("/admin/learning/study-metrics", headers=auth(student)).status_code == 403
