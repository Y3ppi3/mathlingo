"""Живой план (ВКР-06): пересдача после несданной проверки, сделанное сегодня и пропуски."""
from datetime import datetime, time, timedelta

from app.models import Attempt, Skill, Task
from app.services import onboarding
from tests.test_onboarding import TODAY, body, enable, order, profile, skill, student  # noqa: F401 — фикстура
from tests.test_roles import auth

DAY = timedelta(days=1)


# ---------------------------------------------------------------------------- расчёт

def test_work_done_today_is_not_scheduled_again():
    skills = [skill(1), skill(2)]  # по 14 минут
    fresh = onboarding.build_plan(profile(daily=10), skills, TODAY)
    partly = onboarding.build_plan(profile(daily=10), skills, TODAY, spent=240)
    assert fresh["week"][0]["minutes"] == 10 and partly["week"][0]["minutes"] == 6
    assert partly["today_minutes"] == 4 and partly["today_done"] is False
    # Норма выбрана целиком или остатка не хватает даже на одно задание.
    for spent in (600, 540, 5000):
        done = onboarding.build_plan(profile(daily=10), skills, TODAY, spent=spent)
        assert done["today_done"] is True, spent
        assert done["week"][0]["date"] == (TODAY + DAY).isoformat() and done["week"][0]["minutes"] == 10
        assert done["next"] == fresh["next"]  # продолжить всё равно можно
        assert done["finish_date"] > fresh["finish_date"]


def test_a_day_with_a_large_task_is_still_planned():
    plan = onboarding.build_plan(profile(daily=5), [skill(1, practice=(900,), recheck=(60,))], TODAY)
    assert plan["week"][0]["date"] == TODAY.isoformat() and plan["today_done"] is False


def test_deadline_today_counts_what_is_already_done():
    skills = [skill(1)]
    plan = onboarding.build_plan(profile(daily=20, deadline=TODAY), skills, TODAY, spent=1200)
    needed = plan["conflict"]["minutes_needed"]
    assert needed > 20
    assert onboarding.build_plan(profile(daily=needed, deadline=TODAY), skills, TODAY, spent=1200)["conflict"] is None


def test_missed_days_move_the_dates_and_keep_the_tasks():
    skills = [skill(1), skill(2)]
    before = onboarding.build_plan(profile(daily=10), skills, TODAY)
    after = onboarding.build_plan(profile(daily=10), skills, TODAY + 3 * DAY)
    assert [d["lessons"] for d in after["week"]] == [d["lessons"] for d in before["week"]]
    assert after["total_minutes"] == before["total_minutes"]
    assert after["finish_date"] == (TODAY + 5 * DAY).isoformat() and before["finish_date"] == (TODAY + 2 * DAY).isoformat()


# ---------------------------------------------------------------------------- попытки

class Learner:
    def __init__(self, client, db, user):
        enable(db, "onboarding")
        self.client, self.db, self.header = client, db, auth(user)
        self.keys = {t.id: t.correct_answer for t in db.query(Task).all()}

    def skill_id(self, code):
        return self.db.query(Skill.id).filter(Skill.code == code).scalar()

    def goal(self, code, **extra):
        data = body(motive="topic", result="check", skill_ids=[self.skill_id(code)], **extra)
        response = self.client.put("/api/onboarding", headers=self.header, json=data)
        assert response.status_code == 200, response.text
        return response.json()

    def view(self, **params):
        return self.client.get("/api/onboarding", headers=self.header, params=params).json()

    def state(self, code):
        skills = self.client.get("/api/learning/pilot", headers=self.header).json()["skills"]
        return next(s for s in skills if s["code"] == code)

    def diagnose(self, code):
        skill_id = self.skill_id(code)
        data = self.client.get(f"/gamification/skills/{skill_id}/diagnostic", headers=self.header).json()
        self.client.post(f"/gamification/diagnostics/{data['id']}/submit", headers=self.header, json={
            "answers": [{"task_id": t["id"], "answer": self.keys[t["id"]]} for t in data["tasks"]]})

    def solve(self, code, set_name, correct=True):
        group_id = self.state(code)[set_name]["group_id"]
        ids = [i for (i,) in self.db.query(Task.id).filter(Task.task_group_id == group_id).order_by(Task.id)]
        for task_id in ids:
            sent = self.client.post("/gamification/submit-answer", headers=self.header, json={
                "task_id": task_id, "answer": self.keys[task_id] if correct else "нет"})
            assert sent.status_code == 200, sent.text
        return ids


def test_failed_check_brings_practice_and_check_back_until_passed(client, db, student):
    learner = Learner(client, db, student)
    learner.goal("power_rule")
    learner.diagnose("power_rule")
    learner.solve("power_rule", "practice")
    learner.solve("power_rule", "recheck", correct=False)

    plan = learner.view()["plan"]
    assert (plan["next"]["kind"], plan["next"]["retry"]) == ("practice", True)
    assert plan["skills"][0]["status"] == "not_passed" and plan["skills"][0]["check"] == {"correct": 0, "total": 3}
    assert [l["kind"] for d in plan["week"] for l in d["lessons"]] == ["practice", "recheck"]
    state = learner.state("power_rule")
    assert state["retry"]["attempt"] == 2 and state["retry"]["practice"]["answered_task_ids"] == []

    # Ответы на проверку до повторной практики круг не закрывают.
    learner.solve("power_rule", "recheck")
    assert learner.state("power_rule")["retry"]["recheck"]["answered_task_ids"] == []

    learner.solve("power_rule", "practice")
    plan = learner.view()["plan"]
    assert (plan["next"]["kind"], plan["next"]["retry"], plan["next"]["skip_practice"]) == ("recheck", True, False)
    learner.solve("power_rule", "recheck", correct=False)
    assert learner.state("power_rule")["retry"]["attempt"] == 3

    learner.solve("power_rule", "practice")
    learner.solve("power_rule", "recheck")
    plan = learner.view()["plan"]
    assert plan["next"] is None and plan["week"] == []
    assert plan["skills"][0]["status"] == "passed" and plan["skills"][0]["check"] is None
    state = learner.state("power_rule")
    assert state["retry"]["recheck"]["passed"] is True and state["retry"]["attempt"] == 3
    # Первый результат не переписывается: по нему считается перенос.
    assert (state["recheck"]["correct"], state["recheck"]["passed"]) == (0, False)


def test_skipped_practice_becomes_required_after_a_failed_check(client, db, student):
    learner = Learner(client, db, student)
    learner.goal("power_rule", level="confident")
    learner.diagnose("power_rule")
    assert learner.view()["plan"]["next"]["skip_practice"] is True
    learner.solve("power_rule", "recheck", correct=False)
    plan = learner.view()["plan"]
    assert (plan["next"]["kind"], plan["next"]["retry"]) == ("practice", True)
    assert plan["skills"][0]["practice_skipped"] is False


def test_failed_check_asks_to_diagnose_prerequisites(client, db, student):
    learner = Learner(client, db, student)
    learner.goal("chain_rule", level="confident")
    learner.diagnose("chain_rule")
    assert learner.view()["pending"] == []
    learner.solve("chain_rule", "recheck", correct=False)
    view = learner.view()
    assert [p["skill_id"] for p in view["pending"]] == [learner.skill_id("power_rule")] and view["plan"] is None
    learner.diagnose("power_rule")  # без ошибок — предпосылку не назначают
    plan = learner.view()["plan"]
    assert [s["skill_id"] for s in plan["skills"]] == [learner.skill_id("chain_rule")]
    assert plan["next"]["retry"] is True


def test_todays_answers_count_once_by_the_learners_clock(client, db, student):
    learner = Learner(client, db, student)
    learner.goal("power_rule", daily_minutes=60)
    learner.diagnose("power_rule")
    ids = learner.solve("power_rule", "practice")
    learner.solve("power_rule", "practice")  # повтор тех же заданий не добавляет минут
    seconds = sum(s for (s,) in db.query(Task.estimated_time_seconds).filter(Task.id.in_(ids)))
    today = datetime.utcnow().date()
    assert learner.view(today=today.isoformat())["plan"]["today_minutes"] == -(-seconds // 60)

    # 22:00 UTC вчера — это уже сегодня для UTC+3 и ещё вчера для UTC.
    for attempt in db.query(Attempt).filter(Attempt.content_type == "task"):
        attempt.created_at = datetime.combine(today, time()) - timedelta(hours=2)
    db.commit()
    assert learner.view(today=today.isoformat(), utc_offset=180)["plan"]["today_minutes"] > 0
    assert learner.view(today=today.isoformat(), utc_offset=0)["plan"]["today_minutes"] == 0
    assert learner.view(today=today.isoformat(), utc_offset=10 ** 9)["plan"] is not None


def test_changing_goal_or_pace_keeps_progress(client, db, student):
    learner = Learner(client, db, student)
    learner.goal("power_rule")
    learner.diagnose("power_rule")
    learner.solve("power_rule", "practice")
    before = learner.view()["plan"]
    assert learner.view()["plan"] == before and before["next"]["kind"] == "recheck"
    assert learner.goal("power_rule", daily_minutes=45)["plan"]["next"]["kind"] == "recheck"
    learner.goal("chain_rule")
    assert learner.goal("power_rule")["plan"]["next"]["kind"] == "recheck"


def test_a_retake_on_the_same_day_counts_toward_the_daily_goal(client, db, student):
    learner = Learner(client, db, student)
    learner.goal("power_rule", daily_minutes=60)
    learner.diagnose("power_rule")
    practice = learner.solve("power_rule", "practice")
    check = learner.solve("power_rule", "recheck", correct=False)

    def minutes(*groups):
        ids = [i for group in groups for i in group]
        times = dict(db.query(Task.id, Task.estimated_time_seconds).filter(Task.id.in_(ids)))
        return -(-sum(times[i] for i in ids) // 60)

    assert learner.view()["plan"]["today_minutes"] == minutes(practice, check)
    learner.solve("power_rule", "practice")
    assert learner.view()["plan"]["today_minutes"] == minutes(practice, check, practice)
    learner.solve("power_rule", "practice")  # повтор внутри круга — без минут
    assert learner.view()["plan"]["today_minutes"] == minutes(practice, check, practice)
    assert "counted" not in str(learner.state("power_rule"))

    # Пересдача не отличается от обычной попытки там, где у задания нет разбора;
    # после разбора (практика) ответ в очки и освоение не идёт.
    learner.solve("power_rule", "recheck")

    def explained(task_id):
        last = db.query(Attempt).filter(Attempt.content_id == task_id, Attempt.content_type == "task") \
            .order_by(Attempt.id.desc()).first()
        return last.after_explanation

    assert explained(practice[0]) is True and explained(check[0]) is False

