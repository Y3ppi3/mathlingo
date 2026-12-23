"""Каталог тем (ВКР-01, docs/CATALOG.md): покрытие, публикация, предпосылки и порядок плана."""
import json
from fractions import Fraction

import pytest

from app.models import CatalogSkill, FeatureFlag, Skill, SkillPrerequisite, Task, TaskGroup
from app.services import catalog, feature_flags, onboarding
from app.services.pilot import pack_paths
from tests.conftest import authorization_header
from tests.test_onboarding import TODAY, order, profile, skill
from tests.test_pilot_content import formula, loader
from tests.test_roles import auth, make_user

PACKS = {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in pack_paths()}
NEW = ("pilot_derivatives_rules", "pilot_integrals")
ITEMS = [item for name in NEW for s in PACKS[name]["skills"] for item in s["tasks"]]


# ------------------------------------------------------------------ ключи новых наборов (пересчитываются численно)

def poly(terms, x):
    return sum(c * x ** e for c, e in terms)


def slope(f, x, h=1e-5):
    return (f(x + h) - f(x - h)) / (2 * h)


def area(f, a, b, n=200):
    h = (b - a) / n
    return h / 3 * sum((1 if i in (0, n) else 4 if i % 2 else 2) * f(a + i * h) for i in range(n + 1))


def parse(text):
    """«7x − 1», «x⁴/4 + x», «6(2x + 1)²» → функция x."""
    supers = dict(zip("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789"))
    out, i = "", 0
    while i < len(text):
        if text[i] in supers:
            digits = ""
            while i < len(text) and text[i] in supers:
                digits += supers[text[i]]
                i += 1
            out += f"**{digits}"
            continue
        ch = "-" if text[i] == "−" else text[i]
        if ch in "x(" and out and (out[-1].isdigit() or out[-1] == ")"):
            out += "*"
        out += ch
        i += 1
    return lambda x: eval(out, {"__builtins__": {}}, {"x": x})  # noqa: S307 — выражения из файла репозитория


def matches(check, text) -> bool:
    ask = check["ask"]
    points = (0.5, 1.3, 2.0)
    if ask == "tangent":
        f, x0 = lambda x: poly(check["f"], x), check["x0"]
        line = parse(text.removeprefix("y = "))
        k = slope(f, x0)
        return all(abs(line(x) - (f(x0) + k * (x - x0))) < 1e-4 for x in points)
    if ask == "chain":
        f = lambda x: (check["a"] * x + check["b"]) ** check["n"]
        return all(abs(parse(text)(x) - slope(f, x)) < 1e-3 * max(1, abs(slope(f, x))) for x in points)
    if ask == "antiderivative":
        F = parse(text.removesuffix(" + C"))
        return all(abs(slope(F, x) - poly(check["f"], x)) < 1e-4 for x in points)
    value = float(Fraction(text))
    if ask == "slope":
        got = slope(lambda x: poly(check["f"], x), check["x0"])
    elif ask == "tangent_value":
        f, x0 = lambda x: poly(check["f"], x), check["x0"]
        got = f(x0) + slope(f, x0) * (check["x1"] - x0)
    elif ask == "chain_value":
        got = slope(lambda x: (check["a"] * x + check["b"]) ** check["n"], check["x0"])
    elif ask == "antiderivative_value":
        got = check["c"] + area(lambda x: poly(check["f"], x), 0, check["x1"])
    else:
        assert ask == "integral"
        got = area(lambda x: poly(check["f"], x), check["a"], check["b"])
    return abs(got - value) < 1e-3


@pytest.mark.parametrize("item", ITEMS, ids=[i["title"] for i in ITEMS])
def test_new_answer_keys(item):
    check, options = item["check"], item.get("options")
    if options:
        # Ровно один вариант верен, и это тот, что указан в ключе.
        assert [i for i, o in enumerate(options) if matches(check, o)] == [int(item["correct_answer"])]
    else:
        assert item["correct_answer"].isdigit() and matches(check, item["correct_answer"])
    if "f" in check:
        assert formula(check["f"]) in item["content"]


@pytest.mark.parametrize("name", NEW)
def test_new_sets_mirror_and_differ(name):
    for entry in PACKS[name]["skills"]:
        sets = {s: [t for t in entry["tasks"] if t["set"] == s] for s in ("diagnostic", "practice", "recheck")}
        assert [len(v) for v in sets.values()] == [3, 3, 3]
        assert len({json.dumps(t["check"], sort_keys=True) for t in entry["tasks"]}) == 9
        assert len({t["content"] for t in entry["tasks"]}) == 9
        assert all(t.get("explanation") for t in sets["practice"])
        assert not any("explanation" in t for t in sets["diagnostic"] + sets["recheck"])
        assert entry["meta"]["min_correct"] == 3 and entry["requires"]


# ------------------------------------------------------------------ покрытие и публикация

def load_all(db):
    for path in sorted(PACKS):
        loader.load(db, PACKS[path])
    db.commit()


def codes(db):
    return [s.code for s, _, _, _ in catalog.available(db)]


def by_code(db, code):
    return db.query(Skill).filter(Skill.code == code).one()


def test_packs_publish_in_prerequisite_chains(client, db):
    load_all(db)
    assert codes(db) == ["one_sided_limits", "power_rule", "derivative_at_point", "tangent_line", "chain_rule",
                         "antiderivative_power", "definite_integral", "partial_sums"]
    graph = catalog.prerequisites(db)
    assert graph[by_code(db, "definite_integral").id] == [by_code(db, "antiderivative_power").id]
    assert graph[by_code(db, "tangent_line").id] == [by_code(db, "derivative_at_point").id]
    # Повторная загрузка ничего не добавляет и не переписывает правки редактора.
    entry = db.get(CatalogSkill, by_code(db, "power_rule").id)
    entry.min_correct = 2
    db.commit()
    for path in sorted(PACKS):
        assert loader.load(db, PACKS[path])["created"] == []
    assert entry.min_correct == 2


def test_broken_coverage_hides_the_topic_and_what_depends_on_it(client, db):
    load_all(db)
    root = by_code(db, "antiderivative_power")
    task = db.query(Task).filter(Task.skill_id == root.id, Task.title.like("Проверка%")).first()
    task.status = "archived"
    db.commit()
    # Две проверки из трёх при критерии «все три».
    assert "antiderivative_power" not in codes(db) and "definite_integral" not in codes(db)
    assert "criterion_too_high" in catalog.problems(
        db, root, db.get(CatalogSkill, root.id), catalog.prerequisites(db), set())


def test_admin_publishes_only_complete_topics(client, db, admin, content_manager_admin, teacher_admin):
    load_all(db)
    header = authorization_header(content_manager_admin)
    listed = client.get("/admin/catalog", headers=header).json()
    assert {i["name"] for i in listed if i["available"]} >= {"Определённый интеграл", "Частичные суммы и сходимость"}
    tail, root = by_code(db, "definite_integral"), by_code(db, "antiderivative_power")

    # Нельзя снять тему, на которую опирается опубликованная.
    r = client.post(f"/admin/catalog/{root.id}/unpublish", headers=header)
    assert r.status_code == 409 and r.json()["detail"]["names"] == ["Определённый интеграл"]
    assert client.post(f"/admin/catalog/{tail.id}/unpublish", headers=header).json()["published"] is False
    assert client.post(f"/admin/catalog/{root.id}/unpublish", headers=header).status_code == 200

    # Предпосылка не опубликована — зависимую опубликовать нельзя.
    r = client.post(f"/admin/catalog/{tail.id}/publish", headers=header)
    assert r.status_code == 409 and r.json()["detail"]["problems"] == ["prerequisite_unpublished"]
    assert client.post(f"/admin/catalog/{root.id}/publish", headers=header).json()["published"] is True

    entry = db.get(CatalogSkill, tail.id)
    body = {"practice_group_id": entry.practice_group_id, "recheck_group_id": entry.recheck_group_id,
            "min_correct": 3, "durations_confirmed": False, "requires": [root.id]}
    assert client.put(f"/admin/catalog/{tail.id}", headers=header, json=body).status_code == 200
    r = client.post(f"/admin/catalog/{tail.id}/publish", headers=header)
    assert r.json()["detail"]["problems"] == ["durations_unconfirmed"]
    body["durations_confirmed"] = True
    assert client.put(f"/admin/catalog/{tail.id}", headers=header, json=body).status_code == 200
    assert client.post(f"/admin/catalog/{tail.id}/publish", headers=header).json()["published"] is True

    # Опубликованную тему нельзя сохранить неполной; цикл и чужие наборы отклоняются.
    for broken in ({"min_correct": None}, {"recheck_group_id": entry.practice_group_id}):
        r = client.put(f"/admin/catalog/{tail.id}", headers=header, json={**body, **broken})
        assert r.status_code == 409 and r.json()["detail"]["code"] == "published_incomplete", r.text
    r = client.put(f"/admin/catalog/{root.id}", headers=header, json={**body, "requires": [tail.id]})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "prerequisite_cycle"
    assert client.put(f"/admin/catalog/{tail.id}", headers=header, json={**body, "requires": [tail.id]}).status_code == 422
    other = db.get(CatalogSkill, root.id)
    r = client.put(f"/admin/catalog/{tail.id}", headers=header,
                   json={**body, "practice_group_id": other.practice_group_id})
    assert r.status_code == 409 and "foreign_tasks" in r.json()["detail"]["problems"]
    db.expire_all()
    assert db.get(CatalogSkill, tail.id).min_correct == 3 and "definite_integral" in codes(db)

    assert client.get("/admin/catalog").status_code in (401, 403)
    assert client.get("/admin/catalog", headers=authorization_header(teacher_admin)).status_code == 403
    assert client.get("/admin/catalog", headers=auth(make_user(db, "kid"))).status_code in (401, 403)


# ------------------------------------------------------------------ порядок плана

def test_plan_follows_prerequisites_even_against_catalog_order():
    # Каталог перечисляет темы в обратном порядке: 3 опирается на 2, 2 — на 1.
    skills = [skill(3, requires=[2], correct=0), skill(2, requires=[1], correct=1), skill(1, correct=2)]
    for motive in ("semester", "gaps"):
        plan = onboarding.build_plan(profile(motive), skills, TODAY)
        assert [s for s, _ in order(plan)] == [1, 1, 2, 2, 3, 3], motive
        assert [s["skill_id"] for s in plan["skills"]] == [1, 2, 3]
    exam = onboarding.build_plan(profile("exam"), skills, TODAY)
    assert order(exam) == [(1, "practice"), (2, "practice"), (3, "practice"),
                           (1, "recheck"), (2, "recheck"), (3, "recheck")]
    assert onboarding.build_plan(profile("interest"), skills, TODAY)["next"]["skill_id"] == 1


def test_prerequisites_are_checked_only_after_mistakes():
    goal = {**profile("topic", result="check"), "skill_ids": [3]}
    chosen = lambda *skills: [s["skill_id"] for s in onboarding.chosen_skills(goal, list(skills))]
    base = [skill(1), skill(2, requires=[1])]
    assert chosen(*base, skill(3, requires=[2], done=False)) == [3]
    assert chosen(*base, skill(3, requires=[2], correct=3)) == [3]
    # Ошибка в теме — проверяется предпосылка; она сдана без ошибок, дальше не идём.
    assert chosen(*base, skill(3, requires=[2], correct=2)) == [3]
    failed = [skill(1, correct=1), skill(2, requires=[1], correct=1), skill(3, requires=[2], correct=2)]
    assert chosen(*failed) == [1, 2, 3]
    pending = [skill(1), skill(2, requires=[1], done=False), skill(3, requires=[2], correct=2)]
    assert chosen(*pending) == [2, 3]
    # Уже сданную проверкой предпосылку повторно не назначаем.
    passed = [skill(1), skill(2, requires=[1], correct=1, recheck_done=True, passed=True),
              skill(3, requires=[2], correct=2)]
    assert chosen(*passed) == [3]


def test_onboarding_asks_the_prerequisite_diagnostic_after_mistakes(client, db):
    load_all(db)
    db.add(FeatureFlag(key="onboarding", enabled=True, rules={}))
    db.commit()
    feature_flags.invalidate()
    user = make_user(db, "kid")
    tail = by_code(db, "definite_integral")
    body = {"motive": "topic", "result": "check", "level": "beginner", "daily_minutes": 20, "skill_ids": [tail.id]}
    answer = client.put("/api/onboarding", json=body, headers=auth(user)).json()
    assert [p["skill_id"] for p in answer["pending"]] == [tail.id]
    diagnostic = catalog.active_diagnostic(db, tail.id)
    r = client.post(f"/gamification/diagnostics/{diagnostic.id}/submit", headers=auth(user),
                    json={"answers": [{"task_id": i, "answer": "нет"} for i in diagnostic.task_ids]})
    assert r.status_code == 200, r.text
    answer = client.get("/api/onboarding", headers=auth(user)).json()
    assert [p["name"] for p in answer["pending"]] == ["Первообразная степенной функции"] and answer["plan"] is None
