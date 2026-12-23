"""
Подсказки Чубзика (LEARNING_ASSISTANT.md): категории, уровни, отсутствие
ответа в подсказке, авторизация, CSRF и лимит запросов.
"""
import json
import random
import re
from pathlib import Path

import pytest

from app.auth import create_access_token
from app.models import Attempt, ExamTask
from app.services import exam_hints, rate_limit
from app.services.exam_generator import TEMPLATES


def _hdr(user):
    return {"Authorization": f"Bearer {create_access_token({'sub': user.email})}"}


def _task(db, **kw):
    defaults = dict(exam="oge", track=None, task_number=1, topic="Арифметика", difficulty=1,
                    statement="Найдите значение выражения 12 + 7 · 3.", answer_type="single_answer",
                    answer="33", solution="Сначала умножение: 7·3=21, затем 12+21=33.", source="manual")
    defaults.update(kw)
    t = ExamTask(**defaults)
    db.add(t)
    db.commit()
    db.refresh(t)
    return t


# Задания демо-пака (content_packs/sample.ndjson) — те же формулировки.
DEMO = [
    ("Арифметика", "Вычислите: 12 + 7 · 3.", "33", "arithmetic"),
    ("Линейные уравнения", "Решите уравнение x − 5 = 9. В ответ запишите значение x.", "14", "linear_equation"),
    ("Проценты", "Товар стоил 200 рублей и подешевел на 10%. Сколько рублей он стоит теперь?", "180", "percent"),
    ("Дроби", "Найдите значение выражения 3/4 + 1/4.", "1", "fractions"),
    ("Вероятность", "Монету бросают дважды. Какова вероятность выпадения двух орлов? Ответ округлите до сотых.", "0.25", "probability"),
    ("Производная", "Найдите значение производной функции f(x)=x² в точке x=3.", "6", "derivative"),
]


# --- Защита от раскрытия ответа -------------------------------------------

@pytest.mark.parametrize("value,answer,expected", [
    (33, "33", True),
    ("0.25", "0.25", True),
    ("0,25", "0.25", True),
    ("1/4", "0.25", True),     # эквивалентная дробь
    ("25%", "0.25", True),     # эквивалентный процент
    (25, "0.25", True),        # «25» как процентная запись вероятности
    ("2/8", "1/4", True),
    (4, "1/4", False),
    (7, "33", False),
    ("x", "33", False),
])
def test_reveals_answer_detects_equivalent_forms(value, answer, expected):
    assert exam_hints.reveals_answer(value, answer) is expected


def _all_param_values(hint):
    return list(hint.params.values())


@pytest.mark.parametrize("template", TEMPLATES, ids=[t.key for t in TEMPLATES])
def test_generated_tasks_get_specific_hints_without_the_answer(template, db):
    """Все шаблоны генератора, много наборов чисел, все уровни: категория
    распознана, условие разобрано, ни один параметр не равен ответу."""
    rng = random.Random(1234)
    for i in range(40):
        statement, answer, solution, _sig = template.build(rng)
        task = ExamTask(id=1000 + i, exam=template.exam, track=template.track, topic=template.topic,
                        difficulty=template.difficulty, statement=statement, answer_type="single_answer",
                        answer=answer, solution=solution, source="ai")
        category = exam_hints.classify(task)
        assert category != "general", template.topic
        assert exam_hints.parse_params(category, statement), statement
        for level in range(1, exam_hints.MAX_LEVEL + 1):
            hint = exam_hints.build_hint(task, level)
            assert hint.level == level and hint.category == category
            for value in _all_param_values(hint):
                assert not exam_hints.reveals_answer(value, answer), (statement, level, hint)
            # Подсказка не может совпадать с разбором.
            assert solution not in str(hint.params)


@pytest.mark.parametrize("topic,statement,answer,category", DEMO)
def test_demo_pack_tasks_get_specific_hints(topic, statement, answer, category):
    task = ExamTask(id=7, exam="oge", topic=topic, difficulty=1, statement=statement,
                    answer_type="single_answer", answer=answer, source="manual")
    assert exam_hints.classify(task) == category
    assert exam_hints.parse_params(category, statement)
    levels = [exam_hints.build_hint(task, lvl) for lvl in range(1, 5)]
    # Уровни различаются и идут по порядку.
    assert [h.level for h in levels] == [1, 2, 3, 4]
    assert len({h.key for h in levels}) == 4
    for h in levels:
        for value in h.params.values():
            assert not exam_hints.reveals_answer(value, answer)


def test_unlike_fractions_use_common_denominator_hint():
    task = ExamTask(id=3, exam="ege", topic="Дроби", difficulty=1, statement="Найдите значение выражения 3/4 + 1/8.",
                    answer_type="single_answer", answer="7/8", source="manual")
    hint = exam_hints.build_hint(task, 3)
    assert hint.key == "fractions.l3_unlike"
    assert hint.params == {"n": 4, "m": 8}


def test_param_equal_to_answer_falls_back_to_generic_wording():
    # Ответ совпадает с числом из условия: формулировка с числами недопустима.
    task = ExamTask(id=5, exam="oge", topic="Линейные уравнения", difficulty=1,
                    statement="Решите уравнение x − 7 = 0.", answer_type="single_answer", answer="7", source="manual")
    for level in (2, 3):
        hint = exam_hints.build_hint(task, level)
        assert hint.key.endswith("_generic") and hint.params == {}


def test_unknown_topic_and_choice_tasks_get_general_hints():
    unknown = ExamTask(id=9, exam="ege", topic="Стереометрия", difficulty=2, statement="…",
                       answer_type="single_answer", answer="12", source="manual")
    assert exam_hints.build_hint(unknown, 1).key == "general.l1_topic"
    assert exam_hints.build_hint(unknown, 2).key == "general.l2"
    assert exam_hints.build_hint(unknown, 1).params == {"topic": "Стереометрия"}
    choice = ExamTask(id=10, exam="oge", topic="Арифметика", difficulty=1, statement="12 + 7 · 3?",
                      answer_type="multiple_choice", answer="1", source="manual")
    assert exam_hints.build_hint(choice, 2).category == "general"


def test_analog_example_differs_from_the_task_and_never_equals_answer():
    task = ExamTask(id=11, exam="oge", topic="Линейные уравнения", difficulty=1,
                    statement="Решите уравнение x − 5 = 9.", answer_type="single_answer", answer="14", source="manual")
    hint = exam_hints.build_hint(task, 4)
    assert hint.key == "linear_equation.l4_example"
    assert (hint.params["ea"], hint.params["eb"]) != (5, 9)
    assert hint.params["eresult"] != 14


# --- API ------------------------------------------------------------------

def test_hint_endpoint_returns_key_and_params_but_no_answer(client, user, db):
    task = _task(db)
    resp = client.post(f"/api/exam/tasks/{task.id}/hint", headers=_hdr(user), json={"level": 3})
    assert resp.status_code == 200
    body = resp.json()
    assert body["key"] == "arithmetic.l3"
    assert body["params"] == {"a": 12, "b": 7, "c": 3}
    assert body["level"] == 3 and body["max_level"] == 4 and body["has_more"] is True
    assert body["animation"] in {"thinking", "pointing", "encouraging"}
    raw = resp.text
    assert "33" not in raw and "21" not in raw
    assert "answer" not in body and "solution" not in body


def test_hint_requires_authentication(client, db):
    task = _task(db)
    assert client.post(f"/api/exam/tasks/{task.id}/hint", json={"level": 1}).status_code == 401


def test_hint_validates_level_and_task(client, user, db):
    task = _task(db)
    for bad in (0, 5, "x"):
        r = client.post(f"/api/exam/tasks/{task.id}/hint", headers=_hdr(user), json={"level": bad})
        assert r.status_code == 422
    r = client.post(f"/api/exam/tasks/{task.id}/hint", headers=_hdr(user), json={"level": 1, "answer": "33"})
    assert r.status_code == 422  # лишние поля отклоняются
    assert client.post("/api/exam/tasks/999999/hint", headers=_hdr(user), json={"level": 1}).status_code == 404


def test_hint_with_cookie_session_requires_csrf(client, user, db):
    task = _task(db)
    token = create_access_token({"sub": user.email})
    client.cookies.set("token", token)
    assert client.post(f"/api/exam/tasks/{task.id}/hint", json={"level": 1}).status_code == 403
    csrf = client.get("/api/me").headers["x-csrf-token"]
    ok = client.post(f"/api/exam/tasks/{task.id}/hint", headers={"X-CSRF-Token": csrf}, json={"level": 1})
    assert ok.status_code == 200


def test_hint_rate_limited_per_account(client, user, db, monkeypatch):
    monkeypatch.setattr(rate_limit, "EXAM_HINT_PER_ACCOUNT", rate_limit.Limit("exam_hint:acct:test", 3, 600))
    task = _task(db)
    codes = [client.post(f"/api/exam/tasks/{task.id}/hint", headers=_hdr(user), json={"level": 1}).status_code
             for _ in range(4)]
    assert codes == [200, 200, 200, 429]


def test_attempt_records_hints_used_without_affecting_result(client, user, db):
    task = _task(db)
    r = client.post("/api/exam/attempt", headers=_hdr(user),
                    json={"task_id": task.id, "answer": "33", "hints_used": 2})
    assert r.status_code == 200 and r.json()["correct"] is True
    att = db.query(Attempt).filter(Attempt.content_type == "exam").one()
    assert att.hints_used == 2 and att.is_correct is True


# --- Язык интерфейса ----------------------------------------------------------

def test_me_includes_locale_and_put_locale_changes_only_locale(client, user, db):
    user.avatar_id = 4
    db.commit()
    me = client.get("/api/me", headers=_hdr(user)).json()
    assert me["locale"] is None
    r = client.put("/api/me/locale", headers=_hdr(user), json={"locale": "zh-Hans"})
    assert r.status_code == 200 and r.json() == {"locale": "zh-Hans"}
    me = client.get("/api/me", headers=_hdr(user)).json()
    assert me["locale"] == "zh-Hans"
    assert me["avatarId"] == 4 and me["username"] == user.username


@pytest.mark.parametrize("payload,code", [
    ({"locale": "fr"}, 400),
    ({"locale": "zh-Hant"}, 400),
    ({"locale": "zh"}, 400),
    ({"locale": "en", "username": "x"}, 422),
    ({"locale": "x" * 40}, 422),
])
def test_put_locale_validates_input(client, user, payload, code):
    assert client.put("/api/me/locale", headers=_hdr(user), json=payload).status_code == code


def test_put_locale_null_resets_and_requires_auth(client, user):
    client.put("/api/me/locale", headers=_hdr(user), json={"locale": "de"})
    assert client.put("/api/me/locale", headers=_hdr(user), json={"locale": None}).json() == {"locale": None}
    assert client.put("/api/me/locale", json={"locale": "de"}).status_code == 401


# --- Сервер и фронтенд согласованы ------------------------------------------
# Сервер отдаёт только ключ перевода и числа. Если ключа нет в каком-то языке
# или в тексте есть плейсхолдер, которого сервер не передаёт, ученик увидит
# «{{x}}» вместо подсказки. Проверяем все пути build_hint на всех языках.

LOCALES_DIR = Path(__file__).resolve().parents[2] / "mathlingo-frontend" / "src" / "i18n" / "locales"
FRONTEND_LOCALES = ["ru", "en", "de", "zh-Hans"]


def _collect_hints():
    hints = []
    rng = random.Random(99)
    for template in TEMPLATES:
        for i in range(15):
            statement, answer, solution, _sig = template.build(rng)
            task = ExamTask(id=2000 + i, exam=template.exam, track=template.track, topic=template.topic,
                            difficulty=1, statement=statement, answer_type="single_answer", answer=answer)
            hints += [exam_hints.build_hint(task, lvl) for lvl in range(1, exam_hints.MAX_LEVEL + 1)]
    for topic, statement, answer, _cat in DEMO:
        task = ExamTask(id=7, exam="oge", topic=topic, difficulty=1, statement=statement,
                        answer_type="single_answer", answer=answer)
        hints += [exam_hints.build_hint(task, lvl) for lvl in range(1, 5)]
    # Условие не разобралось — обобщённые формулировки каждой категории.
    for topic in list(exam_hints.TOPIC_CATEGORIES) + ["Неизвестная тема", None]:
        task = ExamTask(id=8, exam="oge", topic=topic, difficulty=1, statement="Условие без чисел.",
                        answer_type="single_answer", answer="1")
        hints += [exam_hints.build_hint(task, lvl) for lvl in range(1, 5)]
    # Дроби с разными знаменателями.
    task = ExamTask(id=9, exam="oge", topic="Дроби", difficulty=1, statement="Вычислите 1/3 + 1/6.",
                    answer_type="single_answer", answer="0,5")
    hints.append(exam_hints.build_hint(task, 3))
    return hints


def _lookup(tree, dotted):
    node = tree
    for part in dotted.split("."):
        if not isinstance(node, dict) or part not in node:
            return None
        node = node[part]
    return node if isinstance(node, str) else None


@pytest.mark.skipif(not LOCALES_DIR.is_dir(), reason="фронтенд не лежит рядом (например, в образе бэкенда)")
@pytest.mark.parametrize("locale", FRONTEND_LOCALES)
def test_every_server_hint_key_is_translated_with_matching_placeholders(locale):
    tree = json.loads((LOCALES_DIR / locale / "assistant.json").read_text(encoding="utf-8"))["hints"]
    seen = set()
    for hint in _collect_hints():
        signature = (hint.key, tuple(sorted(hint.params)))
        if signature in seen:
            continue
        seen.add(signature)
        text = _lookup(tree, hint.key)
        assert text, f"{locale}: нет перевода для {hint.key}"
        placeholders = set(re.findall(r"{{\s*(\w+)", text))
        assert placeholders == set(hint.params), (locale, hint.key, placeholders, set(hint.params))
    # Путь через каждую категорию действительно пройден.
    assert {k.split(".")[0] for k, _ in seen} >= set(exam_hints.TOPIC_CATEGORIES.values()) | {"general"}
