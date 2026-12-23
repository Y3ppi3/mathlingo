"""Наборы пилота «Пределы» и «Ряды»: ключи пересчитываются, критерий и описание навыка отдаются ученику."""
import importlib.util
import json
from fractions import Fraction
from pathlib import Path

import pytest

from app.auth import create_access_token
from app.models import FeatureFlag, Task
from app.services import feature_flags
from app.services.pilot import pack_paths

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "load_pilot_content.py"
spec = importlib.util.spec_from_file_location("load_pilot_content", SCRIPT)
loader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(loader)

PACKS = {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in pack_paths()}
NEW = ("pilot_limits", "pilot_series")
ITEMS = [(name, item) for name in NEW for skill in PACKS[name]["skills"] for item in skill["tasks"]]
BUILTIN = json.loads((SCRIPT.parent.parent / "app" / "services" / "builtin_game_content.json").read_text(encoding="utf-8"))


def value(expr: str, **names) -> float:
    return float(eval(expr, {"__builtins__": {}}, names))  # noqa: S307 — выражения из файла репозитория


def approach(expr: str, at: float, side: int) -> float:
    """Численный предел с одной стороны."""
    return value(expr, x=at + side * 1e-7)


def key(item) -> str:
    return item["options"][int(item["correct_answer"])] if item.get("options") else item["correct_answer"]


def shown(text: str) -> float | None:
    """«−6», «7/8», «3» → число; слова → None."""
    try:
        return float(Fraction(text.replace("−", "-").removeprefix("сходится к ")))
    except ValueError:
        return None


def same(number: float, text: str):
    assert shown(text) == pytest.approx(number, abs=1e-4), text


@pytest.mark.parametrize("name,item", ITEMS, ids=[i["title"] for _, i in ITEMS])
def test_answer_key(name, item):
    check, answer = item["check"], key(item)
    ask = check["ask"]
    if item.get("options"):
        assert len(set(item["options"])) == len(item["options"]) == 4
    else:
        # Свободный ввод сравнивается строкой — только натуральные числа.
        assert answer.isdigit()

    if ask in ("left", "right"):
        same(approach(check[ask], check["at"], -1 if ask == "left" else 1), answer)
    elif ask == "value":
        left, right = approach(check["f"], check["at"], -1), approach(check["f"], check["at"], 1)
        assert left == pytest.approx(right, abs=1e-4)
        same(left, answer)
    elif ask in ("two_sided", "kind"):
        left, right = approach(check["left"], check["at"], -1), approach(check["right"], check["at"], 1)
        equal = left == pytest.approx(right, abs=1e-4)
        if ask == "two_sided":
            assert not equal and answer == "не существует"
        elif not equal:
            assert answer == "скачок"
        else:
            assert answer == ("разрыва нет" if check["defined"] else "устранимый разрыв")
    elif ask == "partial":
        same(sum(value(check["term"], n=n) for n in range(1, check["n"] + 1)), answer)
    elif ask == "limit_of_partial":
        assert value(check["partial"], n=10 ** 9) == pytest.approx(value(check["value"]), abs=1e-6)
        same(value(check["value"]), answer)
    elif ask == "sum":
        total = sum(value(check["term"], n=n) for n in range(1, 200_001))
        assert total == pytest.approx(value(check["value"]), abs=1e-4)
        same(value(check["value"]), answer)
    elif ask == "diverges":
        half, full = (sum(value(check["term"], n=n) for n in range(1, size)) for size in (100_000, 200_000))
        # Удвоение числа членов добавляет заметную порцию — у сходящегося ряда она исчезала бы.
        assert full - half > 0.5 and answer == "расходится"
    else:
        assert ask == "concept" and "может и сходиться, и расходиться" in answer


@pytest.mark.parametrize("name", NEW)
def test_sets_are_separate_and_described(name):
    skill, = PACKS[name]["skills"]
    sets = {s: [t for t in skill["tasks"] if t["set"] == s] for s in ("diagnostic", "practice", "recheck")}
    assert [len(v) for v in sets.values()] == [3, 3, 2]
    contents = [t["content"] for t in skill["tasks"]]
    assert len(set(contents)) == len(contents)
    assert all(t.get("explanation") for t in sets["practice"])
    assert not any("explanation" in t for t in sets["diagnostic"] + sets["recheck"])
    meta = skill["meta"]
    assert meta["prerequisites"] and meta["criterion"] and meta["minutes"] > 0
    assert meta["min_correct"] == len(sets["recheck"])
    assert all(meta["course"][k] for k in ("title", "section", "url"))


def test_recheck_examples_are_new(client, db):
    """Зачётных функций и рядов нет ни в других шагах, ни во встроенном содержимом игр."""
    games = {t.get("function_expression", "").replace(" ", "")
             for mode in ("mathlab:limits", "mathlab:series") for t in BUILTIN[mode]["tasks"]}
    for name in NEW:
        tasks = PACKS[name]["skills"][0]["tasks"]
        others = [t["check"] for t in tasks if t["set"] != "recheck"]
        for check in (t["check"] for t in tasks if t["set"] == "recheck"):
            assert check not in others
            for field in ("f", "term", "left", "right"):
                if field in check:
                    assert check[field].replace("**", "^").replace(" ", "") not in games


def test_all_packs_load_and_pilot_reports_the_criterion(client, db, user):
    for pack in PACKS.values():
        loader.load(db, pack)
    db.commit()
    db.add(FeatureFlag(key="adaptive_learning", enabled=True, rules={}))
    db.commit()
    feature_flags.invalidate()
    client.cookies.set("token", create_access_token({"sub": user.email}))
    csrf = {"X-CSRF-Token": client.get("/api/me").headers["x-csrf-token"]}
    keys = {t.id: t.correct_answer for t in db.query(Task).all()}

    def skills():
        response = client.get("/api/learning/pilot")
        assert "correct_answer" not in response.text and "Объяснение" not in response.text
        return {s["code"]: s for s in response.json()["skills"]}

    found = skills()
    # Порядок разделов курса: пределы → производные → интегралы → ряды.
    assert list(found) == ["one_sided_limits", "power_rule", "derivative_at_point", "tangent_line", "chain_rule",
                           "antiderivative_power", "definite_integral", "partial_sums"]
    assert found["one_sided_limits"]["meta"]["explorer"] == "limits"
    assert found["power_rule"]["meta"]["min_correct"] == 3 and found["power_rule"]["meta"]["course"] is None
    assert found["derivative_at_point"]["meta"]["prerequisites"][0] == "Производная степенной функции"

    def pass_skill(code, wrong_in_recheck):
        skill = skills()[code]
        tasks = client.get(f"/gamification/skills/{skill['skill_id']}/diagnostic").json()["tasks"]
        client.post(f"/gamification/diagnostics/{skill['diagnostic']['diagnostic_id']}/submit", headers=csrf,
                    json={"answers": [{"task_id": t["id"], "answer": keys[t["id"]]} for t in tasks]})
        for set_name in ("practice", "recheck"):
            group = client.post(f"/gamification/task-groups/{skill[set_name]['group_id']}/data", headers=csrf).json()
            for i, t in enumerate(group["tasks"]):
                assert skills()[code]["recheck"]["passed"] is None
                wrong = wrong_in_recheck and set_name == "recheck" and i == 0
                client.post("/gamification/submit-answer", headers=csrf,
                            json={"task_id": t["id"], "answer": "нет" if wrong else keys[t["id"]]})
        return skills()[code]

    assert pass_skill("one_sided_limits", False)["recheck"]["passed"] is True
    failed = pass_skill("partial_sums", True)
    assert failed["recheck"]["passed"] is False and failed["next"] is None
