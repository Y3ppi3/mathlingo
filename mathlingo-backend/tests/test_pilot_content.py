"""Учебный набор пилота по производным: ключи ответов, загрузка и ученические API."""
import importlib.util
import json
from fractions import Fraction
from pathlib import Path

import pytest

from app.auth import create_access_token
from app.models import Assignment, Attempt, Diagnostic, FeatureFlag, GameScenario, Skill, Task, TaskGroup, User
from app.services import feature_flags

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "load_pilot_content.py"
spec = importlib.util.spec_from_file_location("load_pilot_content", SCRIPT)
loader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(loader)

PACK = json.loads(loader.DEFAULT_PACK.read_text(encoding="utf-8"))
ITEMS = [(skill["code"], item) for skill in PACK["skills"] for item in skill["tasks"]]
SUP = str.maketrans("0123456789-", "⁰¹²³⁴⁵⁶⁷⁸⁹⁻")


def power(exponent):
    return "x" if exponent == 1 else "x" + str(exponent).translate(SUP)


def formula(terms):
    out = ""
    for coef, exp in terms:
        body = str(abs(coef)) if exp == 0 else ("" if abs(coef) == 1 else str(abs(coef))) + power(exp)
        sign = "−" if coef < 0 else ""
        out += sign + body if not out else (" − " if coef < 0 else " + ") + body
    return out


def derivative(terms):
    return [(coef * exp, exp - 1) for coef, exp in terms if exp]


@pytest.mark.parametrize("code,item", ITEMS, ids=[f"{c}:{i['title']}" for c, i in ITEMS])
def test_answer_key_matches_the_computed_derivative(code, item):
    check = item["check"]
    f, df = check["f"], derivative(check["f"])
    assert f"f(x) = {check.get('shown') or formula(f)}" in item["content"]

    if check["ask"] == "derivative":
        options = item["options"]
        assert len(set(options)) == len(options) == 4
        assert options.count(formula(df)) == 1
        assert options[int(item["correct_answer"])] == formula(df)
        return
    if check["ask"] == "coefficient":
        (coef, exp), = df
        assert f"a·{power(exp)}" in item["content"]
        expected = coef
    else:
        x0 = check["x0"]
        assert f"x₀ = {x0}".replace("-", "−") in item["content"]
        expected = sum(coef * Fraction(x0) ** exp for coef, exp in df)
    # Вводимый ответ сравнивается как строка, поэтому только натуральные числа.
    assert item["answer_type"] == "single_answer"
    assert expected > 0 and item["correct_answer"] == str(expected)


@pytest.mark.parametrize("skill", PACK["skills"], ids=lambda s: s["code"])
def test_three_sets_mirror_subtypes_with_different_functions(skill):
    sets = {name: [t for t in skill["tasks"] if t["set"] == name] for name in ("diagnostic", "practice", "recheck")}
    assert [len(sets[n]) for n in sets] == [3, 4, 3]
    subtypes = {t["subtype"] for t in sets["diagnostic"]}
    assert len(subtypes) == 3
    for tasks in sets.values():
        assert {t["subtype"] for t in tasks} == subtypes

    questions = [json.dumps([t["check"]["f"], t["check"].get("x0")]) for t in skill["tasks"]]
    assert len(set(questions)) == len(questions)
    # Объяснения — только у практики: submit-answer вернул бы их и до диагностики.
    assert all(t.get("explanation") for t in sets["practice"])
    assert not any("explanation" in t for t in sets["diagnostic"] + sets["recheck"])


def load(db):
    result = loader.load(db, PACK)
    db.commit()
    return result


def counts(db):
    return [db.query(model).count() for model in (Skill, Task, TaskGroup, Diagnostic, GameScenario)]


def test_rerun_adds_nothing(client, db):
    assert len(load(db)["created"]) == 1 + 2 + 4 + 20 + 2 + 2  # раздел, навыки, группы, задания, диагностики, темы каталога
    before = counts(db)
    assert load(db)["created"] == []
    assert counts(db) == before == [2, 20, 4, 2, 0]


@pytest.mark.parametrize("change", ["content", "status", "diagnostic"])
def test_edited_database_is_left_alone(client, db, change):
    result = load(db)
    entry = result["skills"]["power_rule"]
    if change == "diagnostic":
        db.add(Diagnostic(skill_id=entry["skill_id"], task_ids=[next(iter(entry["tasks"]))]))
    else:
        task = db.get(Task, next(iter(entry["tasks"])))
        setattr(task, change, "archived" if change == "status" else "Правка редактора")
    db.commit()
    before = counts(db)

    with pytest.raises(loader.Conflict):
        loader.load(db, PACK)
    db.rollback()
    assert counts(db) == before


def test_refuses_the_database_from_env_file(tmp_path, monkeypatch, capsys):
    env = tmp_path / ".env"
    env.write_text("DATABASE_URL=postgresql://u:p@localhost:5432/working\n")
    monkeypatch.setattr(loader, "ENV_FILE", env)

    assert loader.main(["--database-url", "postgresql://other@127.0.0.1/working", "--apply"]) == 2
    assert "отказ" in capsys.readouterr().err


def test_student_completes_all_three_steps(client, db, user):
    result = load(db)
    client.cookies.set("token", create_access_token({"sub": user.email}))
    csrf = {"X-CSRF-Token": client.get("/api/me").headers["x-csrf-token"]}
    keys = {t.id: (t.correct_answer, t.description) for t in db.query(Task).all()}

    for entry in result["skills"].values():
        skill_id = entry["skill_id"]
        shown = client.get(f"/gamification/skills/{skill_id}/diagnostic")
        assert shown.status_code == 200 and "correct_answer" not in shown.text and "Объяснение" not in shown.text
        tasks = shown.json()["tasks"]
        answers = [{"task_id": t["id"], "answer": keys[t["id"]][0] if i else "нет", "hints_used": i % 2}
                   for i, t in enumerate(tasks)]
        sent = client.post(f"/gamification/diagnostics/{entry['diagnostic_id']}/submit",
                           json={"answers": answers}, headers=csrf)
        assert [r["is_correct"] for r in sent.json()["results"]] == [False, True, True]

        for set_name, size in (("practice", 4), ("recheck", 3)):
            group = client.post(f"/gamification/task-groups/{entry['groups'][set_name]}/data", headers=csrf)
            assert group.status_code == 200 and "correct_answer" not in group.text
            assert "Объяснение" not in group.text
            tasks = group.json()["tasks"]
            assert [t["id"] for t in tasks] == sorted(t["id"] for t in tasks) and len(tasks) == size
            for i, t in enumerate(tasks):
                correct, explanation = keys[t["id"]]
                right = i != 0
                response = client.post("/gamification/submit-answer", headers=csrf, json={
                    "task_id": t["id"], "answer": correct if right else "нет", "hints_used": 2 if i == 1 else 0})
                assert response.json()["isCorrect"] is right
                if set_name == "practice":
                    assert response.json()["feedback"] == explanation
                    assert explanation.startswith(Task.EXPLANATION_PREFIX)
                else:
                    assert response.json()["feedback"] == (None if right else "Попробуйте ещё раз")

        rows = db.query(Attempt).filter(Attempt.skill_id == skill_id).order_by(Attempt.id).all()
        assert [a.content_type for a in rows] == ["diagnostic"] * 3 + ["task"] * 7
        assert [a.hints_used for a in rows] == [0, 1, 0, 0, 2, 0, 0, 0, 2, 0]
        assert [a.is_correct for a in rows] == [False, True, True, False, True, True, True, False, True, True]


def test_retry_after_explanation_is_not_independent_evidence(client, db, user):
    entry = load(db)["skills"]["power_rule"]
    client.cookies.set("token", create_access_token({"sub": user.email}))
    csrf = {"X-CSRF-Token": client.get("/api/me").headers["x-csrf-token"]}
    task_id = next(i for i, meta in entry["tasks"].items() if meta[0] == "practice")
    key = db.get(Task, task_id).correct_answer

    def submit(answer):
        return client.post("/gamification/submit-answer", headers=csrf,
                           json={"task_id": task_id, "answer": answer}).json()

    def mastery_state():
        return client.get(f"/gamification/skills/{entry['skill_id']}/mastery").json()

    assert submit("нет")["isCorrect"] is False
    before = mastery_state()
    retry = submit(key)
    # Ученик получает разбор и отметку «верно», но ни освоение, ни очки не растут.
    assert retry["isCorrect"] is True and retry["points"] == 0 and retry["feedback"]
    after = mastery_state()
    assert (after["sample_size"], after["factors"]) == (before["sample_size"], before["factors"])
    rows = db.query(Attempt).order_by(Attempt.id).all()
    assert [(a.task_id, a.after_explanation) for a in rows] == [(task_id, False), (task_id, True)]


def test_diagnostic_attempts_keep_the_task_and_its_time_norm(client, db, user):
    entry = load(db)["skills"]["power_rule"]
    client.cookies.set("token", create_access_token({"sub": user.email}))
    csrf = {"X-CSRF-Token": client.get("/api/me").headers["x-csrf-token"]}
    ids = [i for i, meta in entry["tasks"].items() if meta[0] == "diagnostic"]
    norms = {i: db.get(Task, i).estimated_time_seconds for i in ids}

    sent = client.post(f"/gamification/diagnostics/{entry['diagnostic_id']}/submit", headers=csrf,
                       json={"answers": [{"task_id": i, "answer": "нет", "time_spent_ms": norms[i] * 500} for i in ids]})

    assert sent.json()["mastery"]["factors"]["avg_time_ratio"] == 0.5
    assert [a.task_id for a in db.query(Attempt).order_by(Attempt.id)] == ids


def test_description_without_prefix_stays_hidden(client, db, user):
    task = Task(title="t", subject="derivatives", status="published", correct_answer="1",
                description="внутренняя заметка редактора")
    db.add(task)
    db.commit()
    client.cookies.set("token", create_access_token({"sub": user.email}))
    csrf = {"X-CSRF-Token": client.get("/api/me").headers["x-csrf-token"]}

    for answer, feedback in (("1", None), ("2", "Попробуйте ещё раз")):
        body = client.post("/gamification/submit-answer", headers=csrf,
                           json={"task_id": task.id, "answer": answer}).json()
        assert body["feedback"] == feedback


@pytest.mark.parametrize("code,item", [(c, i) for c, i in ITEMS if i["check"]["ask"] == "value"],
                         ids=[i["title"] for _, i in ITEMS if i["check"]["ask"] == "value"])
def test_typical_wrong_methods_do_not_give_the_key(code, item):
    f, x0 = item["check"]["f"], Fraction(item["check"]["x0"])
    wrong = {
        "не дифференцировали": sum(k * x0 ** n for k, n in f),
        "не понизили степень": sum(k * n * x0 ** n for k, n in f),
        "забыли множитель n": sum(k * x0 ** (n - 1) for k, n in f),
    }
    assert [name for name, value in wrong.items() if str(value) == item["correct_answer"]] == []


# --- Пилот на дашборде (GET /api/learning/pilot) ---

def enable_pilot(db, user_ids=None):
    rules = {} if user_ids is None else {"users": user_ids}
    db.add(FeatureFlag(key="adaptive_learning", enabled=user_ids is None, rules=rules))
    db.commit()
    feature_flags.invalidate()


def signed_in(client, user):
    client.cookies.set("token", create_access_token({"sub": user.email}))
    return {"X-CSRF-Token": client.get("/api/me").headers["x-csrf-token"]}


def test_pilot_is_off_by_default(client, db, user):
    load(db)
    signed_in(client, user)

    response = client.get("/api/learning/pilot")

    assert response.status_code == 404 and response.json()["detail"]["code"] == "feature_disabled"
    assert client.get("/api/features").json()["adaptive_learning"] is False


def test_pilot_walks_through_the_three_steps(client, db, user):
    result = load(db)
    enable_pilot(db, [user.id])
    csrf = signed_in(client, user)
    keys = {t.id: t.correct_answer for t in db.query(Task).all()}

    def skill():
        response = client.get("/api/learning/pilot")
        assert "correct_answer" not in response.text and "Объяснение" not in response.text
        return response.json()["skills"][0]

    entry = result["skills"]["power_rule"]
    state = skill()
    assert (state["code"], state["skill_id"], state["next"]) == ("power_rule", entry["skill_id"], "diagnostic")
    assert state["diagnostic"]["diagnostic_id"] == entry["diagnostic_id"]
    assert (state["practice"]["group_id"], state["recheck"]["group_id"]) == (
        entry["groups"]["practice"], entry["groups"]["recheck"])

    tasks = client.get(f"/gamification/skills/{state['skill_id']}/diagnostic").json()["tasks"]
    client.post(f"/gamification/diagnostics/{entry['diagnostic_id']}/submit", headers=csrf,
                json={"answers": [{"task_id": t["id"], "answer": keys[t["id"]]} for t in tasks]})
    assert skill()["next"] == "practice"

    for set_name, next_step in (("practice", "recheck"), ("recheck", None)):
        ids = [i for i, meta in entry["tasks"].items() if meta[0] == set_name]
        for n, task_id in enumerate(ids):
            assert skill()[set_name]["correct"] is None
            client.post("/gamification/submit-answer", headers=csrf,
                        json={"task_id": task_id, "answer": "нет" if n == 0 else keys[task_id]})
            assert skill()[set_name]["answered_task_ids"] == ids[:n + 1]
        # Повтор первого задания не переписывает первый ответ.
        client.post("/gamification/submit-answer", headers=csrf, json={"task_id": ids[0], "answer": keys[ids[0]]})
        state = skill()
        assert (state[set_name]["correct"], state["next"]) == (len(ids) - 1, next_step)


def test_pilot_shows_only_own_progress_and_hides_incomplete_sets(client, db, user):
    result = load(db)
    enable_pilot(db)
    other = User(username="other", email="other@example.com", hashed_password="x")
    db.add(other)
    db.commit()
    entry = result["skills"]["power_rule"]
    practice = [i for i, meta in entry["tasks"].items() if meta[0] == "practice"]
    db.add(Attempt(user_id=other.id, content_type="task", content_id=practice[0], task_id=practice[0],
                   skill_id=entry["skill_id"], is_correct=True))
    for task in db.query(Task).filter(Task.task_group_id == result["skills"]["derivative_at_point"]["groups"]["recheck"]):
        task.status = "draft"
    db.commit()
    signed_in(client, user)

    skills = client.get("/api/learning/pilot").json()["skills"]

    assert [s["code"] for s in skills] == ["power_rule"]
    assert skills[0]["practice"]["answered_task_ids"] == []


def test_pilot_keeps_teacher_assignment_first_and_route_unchanged(client, db, user):
    load(db)
    db.add(Assignment(title="Карта от преподавателя", content_type="game", content_id="number-line",
                      target_type="user", target_id=user.id))
    db.commit()
    signed_in(client, user)
    before = (client.get("/api/learning/route").json(), client.get("/api/learning/assignments").json())

    enable_pilot(db)

    assert client.get("/api/learning/pilot").json()["assignment"]["title"] == "Карта от преподавателя"
    assert (client.get("/api/learning/route").json(), client.get("/api/learning/assignments").json()) == before
