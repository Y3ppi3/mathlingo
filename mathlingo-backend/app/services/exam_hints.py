"""
Прогрессивные подсказки Чубзика для тренажёра ЕГЭ/ОГЭ (LEARNING_ASSISTANT.md).

Принципы:
  * Детерминированно, без LLM: категория задания определяется по теме и
    разбору условия (шаблоны exam_generator.py и демо-пака), подсказка —
    ключ перевода + числовые параметры из УСЛОВИЯ.
  * Подсказка не раскрывает ответ. Клиент получает только ключ и параметры;
    ответ и разбор сервер отдаёт по-прежнему лишь в /attempt. Перед выдачей
    каждый параметр сверяется с ответом (с учётом эквивалентных форм: 0.25,
    1/4, 25%); при совпадении уровень заменяется общей формулировкой без
    чисел.
  * Тексты подсказок живут во фронтенд-переводах (namespace assistant), поэтому
    смена языка перерисовывает уже полученную подсказку без нового запроса.

Уровни (одинаковы для всех категорий):
  1 — понятие;  2 — метод;  3 — следующий шаг (без результата);
  4 — другая формулировка / аналогичный пример с ДРУГИМИ числами.
"""
import random
import re
from dataclasses import dataclass, field
from fractions import Fraction
from typing import Dict, List, Optional, Union

from app.models import ExamTask

MAX_LEVEL = 4

Param = Union[int, str]

# Тема в банке (русская, как в ExamTask.topic) → категория подсказок.
TOPIC_CATEGORIES = {
    "арифметика": "arithmetic",
    "линейные уравнения": "linear_equation",
    "проценты": "percent",
    "дроби": "fractions",
    "геометрия": "rectangle_area",
    "вероятность": "probability",
    "производная": "derivative",
}

CATEGORIES = ("arithmetic", "linear_equation", "percent", "fractions",
              "rectangle_area", "probability", "derivative", "general")

# Анимация Чубзика для уровня подсказки — чисто презентационная.
LEVEL_ANIMATION = {1: "thinking", 2: "pointing", 3: "pointing", 4: "encouraging"}


@dataclass
class Hint:
    level: int
    category: str
    key: str
    params: Dict[str, Param] = field(default_factory=dict)

    @property
    def animation(self) -> str:
        return LEVEL_ANIMATION.get(self.level, "thinking")


# --- Разбор условия -------------------------------------------------------

_MINUS = "−-"
_NUM = r"(\d+)"


def _ints(pattern: str, text: str) -> Optional[List[int]]:
    m = re.search(pattern, text)
    return [int(g) for g in m.groups()] if m else None


def parse_params(category: str, statement: str) -> Optional[Dict[str, int]]:
    """Числа из условия для известных шаблонов; None — условие не распознано."""
    s = statement.replace(" ", " ")
    if category == "arithmetic":
        v = _ints(rf"{_NUM}\s*\+\s*{_NUM}\s*[·*×]\s*{_NUM}", s)
        return dict(a=v[0], b=v[1], c=v[2]) if v else None
    if category == "linear_equation":
        v = _ints(rf"x\s*[{_MINUS}]\s*{_NUM}\s*=\s*{_NUM}", s)
        return dict(a=v[0], b=v[1]) if v else None
    if category == "percent":
        v = _ints(rf"стоил\s+{_NUM}.*?на\s+{_NUM}\s*%", s)
        return dict(price=v[0], percent=v[1]) if v else None
    if category == "fractions":
        v = _ints(rf"{_NUM}\s*/\s*{_NUM}\s*\+\s*{_NUM}\s*/\s*{_NUM}", s)
        return dict(a=v[0], n=v[1], b=v[2], m=v[3]) if v else None
    if category == "rectangle_area":
        v = _ints(rf"прямоугольника со сторонами\s+{_NUM}\s+и\s+{_NUM}", s)
        return dict(a=v[0], b=v[1]) if v else None
    if category == "probability":
        v = _ints(rf"бросают\s+{_NUM}\s+раз", s)
        if v:
            return dict(n=v[0])
        if re.search(r"бросают дважды", s):
            return dict(n=2)
        return None
    if category == "derivative":
        v = _ints(rf"f\(x\)\s*=\s*{_NUM}x²\s*\+\s*{_NUM}x\s+в точке x₀\s*=\s*{_NUM}", s)
        if v:
            return dict(a=v[0], b=v[1], x0=v[2])
        v = _ints(rf"f\(x\)\s*=\s*x²\s+в точке x\s*=\s*{_NUM}", s)
        return dict(a=1, b=0, x0=v[0]) if v else None
    return None


def classify(task: ExamTask) -> str:
    topic = (task.topic or "").strip().lower()
    category = TOPIC_CATEGORIES.get(topic, "general")
    if task.answer_type != "single_answer":
        return "general"
    return category


# --- Защита от раскрытия ответа -------------------------------------------

def _as_fraction(value: Param) -> Optional[Fraction]:
    text = str(value).strip().replace(",", ".").replace("−", "-").replace(" ", "")
    if not text:
        return None
    try:
        if text.endswith("%"):
            return Fraction(text[:-1]) / 100
        return Fraction(text)  # понимает «3», «0.25», «1/4»
    except (ValueError, ZeroDivisionError):
        return None


def reveals_answer(value: Param, answer: Optional[str]) -> bool:
    """True, если значение — ответ в той же или эквивалентной форме
    (0.25 ≡ 1/4 ≡ 25%) либо совпадает с ним как строка."""
    if answer is None:
        return False
    target = _as_fraction(answer)
    candidate = _as_fraction(value)
    if target is not None and candidate is not None:
        if candidate == target:
            return True
        # «25» как процентная запись ответа 0.25 тоже считается раскрытием.
        if candidate == target * 100 and target < 1:
            return True
        return False
    return str(value).strip().lower() == str(answer).strip().lower()


def safe_params(params: Dict[str, Param], answer: Optional[str]) -> bool:
    return not any(reveals_answer(v, answer) for v in params.values())


# --- Аналогичные примеры (уровень 4) --------------------------------------

def _analog(category: str, params: Dict[str, int], answer: Optional[str], seed: int) -> Optional[Dict[str, int]]:
    """Пример того же вида с другими числами. Его результат тоже параметр и
    проходит ту же проверку: он не должен совпасть с ответом задания."""
    rng = random.Random(seed)
    for _ in range(20):
        if category == "arithmetic":
            a, b, c = rng.randint(2, 9), rng.randint(2, 5), rng.randint(2, 5)
            ex = dict(ea=a, eb=b, ec=c, eprod=b * c, eresult=a + b * c)
        elif category == "linear_equation":
            a, b = rng.randint(2, 9), rng.randint(2, 9)
            ex = dict(ea=a, eb=b, eresult=a + b)
        elif category == "percent":
            price, pct = rng.choice([60, 80, 120, 300]), rng.choice([10, 50])
            ex = dict(eprice=price, epercent=pct, epart=price * pct // 100, eresult=price - price * pct // 100)
        elif category == "fractions":
            n = rng.choice([3, 7, 9])
            a, b = rng.randint(1, n - 2), 1
            ex = dict(ea=a, eb=b, en=n, esum=a + b)
        elif category == "rectangle_area":
            a, b = rng.randint(2, 6), rng.randint(2, 6)
            ex = dict(ea=a, eb=b, eresult=a * b)
        elif category == "probability":
            # Другой опыт: игральная кость, P(шестёрка) = 1/6.
            ex = dict(esides=6)
        elif category == "derivative":
            a, x0 = rng.randint(2, 4), rng.randint(1, 3)
            ex = dict(ea=a, eda=3 * a, ex0=x0, eresult=3 * a * x0 * x0)
        else:
            return None
        if safe_params(ex, answer):
            return ex
    return None


# --- Выдача подсказки ------------------------------------------------------

def build_hint(task: ExamTask, level: int) -> Hint:
    """Подсказка уровня level (1..MAX_LEVEL) для задания."""
    level = max(1, min(MAX_LEVEL, int(level)))
    category = classify(task)
    if category == "general":
        if level == 1 and task.topic:
            return Hint(level, "general", "general.l1_topic", {"topic": task.topic})
        return Hint(level, "general", f"general.l{level}")

    params = parse_params(category, task.statement or "") or {}
    generic = Hint(level, category, f"{category}.l{level}_generic")

    if level == 4:
        if not params:
            return generic
        example = _analog(category, params, task.answer, seed=task.id or 0)
        if example is None:
            return generic
        return Hint(level, category, f"{category}.l4_example", example)

    if not params:
        return generic
    if category == "fractions" and level == 3 and params.get("n") != params.get("m"):
        chosen = {k: params[k] for k in ("n", "m")}
        if safe_params(chosen, task.answer):
            return Hint(level, category, "fractions.l3_unlike", chosen)
        return generic
    # Только параметры, которые нужны тексту уровня, и только безопасные.
    needed = LEVEL_PARAMS.get(category, {}).get(level, ())
    chosen = {k: params[k] for k in needed if k in params}
    if needed and (len(chosen) != len(needed) or not safe_params(chosen, task.answer)):
        return generic
    return Hint(level, category, f"{category}.l{level}" + ("" if needed else "_generic"), chosen)


# Какие числа из условия использует формулировка каждого уровня. Числа —
# только из условия: промежуточные результаты (7·3=21) и ответ не передаются.
LEVEL_PARAMS: Dict[str, Dict[int, tuple]] = {
    "arithmetic": {1: (), 2: ("b", "c"), 3: ("a", "b", "c")},
    "linear_equation": {1: (), 2: ("a",), 3: ("a", "b")},
    "percent": {1: (), 2: ("percent",), 3: ("price", "percent")},
    "fractions": {1: (), 2: ("n", "m"), 3: ("a", "b", "n")},
    "rectangle_area": {1: (), 2: ("a", "b"), 3: ()},
    "probability": {1: (), 2: ("n",), 3: ("n",)},
    "derivative": {1: (), 2: (), 3: ("x0",)},
}
