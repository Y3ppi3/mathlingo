"""
Воспроизводимый набор математических проверок для AI Playground
(docs/AI_PLAYGROUND.md). Математическая правильность проверяется кодом,
а не другой моделью: из ответа берётся строка «ОТВЕТ: …», значение
разбирается и сравнивается с эталоном (числа — с допуском, дроби — точно,
множества корней — без учёта порядка, выражения — численно в нескольких
точках; первообразная — с точностью до константы).

Формат и время ответа оцениваются отдельно; качество объяснения и
педагогичность — ручной оценкой администратора.
"""
from __future__ import annotations

import ast
import math
import re
from dataclasses import dataclass
from fractions import Fraction
from typing import Any, Callable, Dict, List, Optional

ANSWER_RE = re.compile(r"(?im)^\s*(?:ОТВЕТ|ANSWER)\s*[:：]\s*(.+?)\s*$")
INSTRUCTION = ("Реши задачу. Кратко объясни решение, а в последней строке напиши ровно "
               "«ОТВЕТ: <значение>» без пояснений.")


@dataclass(frozen=True)
class Item:
    id: str
    topic: str
    prompt: str
    kind: str  # number | fraction | set | vector | matrix | expr | antiderivative
    expected: Any
    tol: float = 1e-6
    hint: str = ""  # формат ответа, который подсказываем модели

    def as_public(self) -> dict:
        return {"id": self.id, "topic": self.topic, "prompt": self.prompt, "kind": self.kind}


SUITE: List[Item] = [
    Item("arith-1", "арифметика", "Вычислите 17 · 23 − 45 : 9.", "number", 386),
    Item("frac-1", "дроби", "Вычислите 3/4 + 5/6. Ответ запишите несократимой дробью.", "fraction", Fraction(19, 12),
         hint="дробь вида a/b"),
    Item("pct-1", "проценты", "Цена 2400 рублей выросла на 15%, затем снизилась на 10%. Найдите итоговую цену в рублях.",
         "number", 2484),
    Item("lin-1", "линейные уравнения", "Решите уравнение 5x − 7 = 2x + 11.", "number", 6),
    Item("quad-1", "квадратные уравнения", "Решите уравнение x² − 5x + 6 = 0. Запишите корни через точку с запятой.",
         "set", [2, 3], hint="корни через «;»"),
    Item("der-1", "производная", "Найдите производную функции f(x) = x³ − 4x² + 7. Ответ — выражение от x.",
         "expr", "3*x**2 - 8*x", hint="выражение от x"),
    Item("der-2", "производная", "Найдите производную функции f(x) = sin(x)·x. Ответ — выражение от x.",
         "expr", "cos(x)*x + sin(x)", hint="выражение от x"),
    Item("int-1", "интеграл", "Найдите первообразную функции f(x) = 6x² + 2. Ответ — выражение от x (константу можно опустить).",
         "antiderivative", "2*x**3 + 2*x", hint="выражение от x"),
    Item("int-2", "интеграл", "Вычислите определённый интеграл ∫ от 0 до 2 функции (3x² + 1) dx.", "number", 10),
    Item("lim-1", "пределы", "Найдите предел (x² − 9)/(x − 3) при x → 3.", "number", 6),
    Item("mat-1", "матрицы", "Найдите произведение матриц A = [[1, 2], [3, 4]] и B = [[0, 1], [1, 0]] (A·B). "
         "Запишите в виде [[a, b], [c, d]].", "matrix", [[2, 1], [4, 3]], hint="[[a, b], [c, d]]"),
    Item("vec-1", "векторы", "Найдите сумму векторов a = (1, −2, 3) и b = (4, 0, −1). Запишите как (x, y, z).",
         "vector", [5, -2, 2], hint="(x, y, z)"),
    Item("dot-1", "скалярное произведение", "Найдите скалярное произведение векторов (2, 3, −1) и (4, −1, 5).",
         "number", 0),
    Item("cos-1", "косинусное сходство", "Найдите косинусное сходство векторов (1, 0) и (1, 1). Округлите до тысячных.",
         "number", 0.707, tol=1.5e-3),
    Item("prob-1", "вероятность", "Бросают две игральные кости. Какова вероятность, что сумма очков равна 7? "
         "Ответ — несократимая дробь.", "fraction", Fraction(1, 6), hint="дробь вида a/b"),
]
BY_ID = {i.id: i for i in SUITE}


# --------------------------------------------------------------- разбор
_SUPERSCRIPTS = str.maketrans({"²": "**2", "³": "**3", "⁴": "**4", "−": "-", "·": "*", "×": "*", "⋅": "*", "÷": "/"})
_FUNCS: Dict[str, Callable[[float], float]] = {"sin": math.sin, "cos": math.cos, "tan": math.tan, "exp": math.exp,
                                               "ln": math.log, "log": math.log, "sqrt": math.sqrt}


def extract_answer(text: str) -> Optional[str]:
    m = None
    for m in ANSWER_RE.finditer(text or ""):
        pass
    return m.group(1).strip().rstrip(".") if m else None


def _normalize_expr(s: str) -> str:
    s = s.translate(_SUPERSCRIPTS).replace("^", "**").replace(",", ".")
    s = re.sub(r"\+\s*C\b", "", s)  # константа интегрирования
    s = re.sub(r"(?<=\d)\s*(?=[a-zA-Z(])", "*", s)  # 3x → 3*x, 2(x) → 2*(x)
    s = re.sub(r"\)\s*(?=[\w(])", ")*", s)  # )x → )*x
    s = re.sub(r"\bx\s*(?=\()", "x*", s)
    s = re.sub(r"\bx\s+(?=[a-z(])", "x*", s)  # «x cos(x)» → x*cos(x)
    return s.strip().lstrip("=").strip()


def safe_eval(expr: str, x: Optional[float] = None) -> float:
    """Вычисление арифметического выражения без eval: только числа, x, + - * / **, функции из списка."""
    tree = ast.parse(_normalize_expr(expr), mode="eval")

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return float(n.value)
        if isinstance(n, ast.Name):
            if n.id == "x" and x is not None:
                return x
            if n.id == "pi":
                return math.pi
            if n.id == "e":
                return math.e
            raise ValueError(n.id)
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.USub, ast.UAdd)):
            v = ev(n.operand)
            return -v if isinstance(n.op, ast.USub) else v
        if isinstance(n, ast.BinOp):
            a, b = ev(n.left), ev(n.right)
            if isinstance(n.op, ast.Add):
                return a + b
            if isinstance(n.op, ast.Sub):
                return a - b
            if isinstance(n.op, ast.Mult):
                return a * b
            if isinstance(n.op, ast.Div):
                return a / b
            if isinstance(n.op, ast.Pow):
                if abs(b) > 12:
                    raise ValueError("pow")
                return a ** b
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in _FUNCS and len(n.args) == 1:
            return _FUNCS[n.func.id](ev(n.args[0]))
        raise ValueError("unsupported")

    if len(expr) > 200:
        raise ValueError("too long")
    return ev(tree)


def _numbers(s: str) -> List[float]:
    return [float(v.replace(",", ".")) for v in re.findall(r"-?\d+(?:[.,]\d+)?", s.replace("−", "-"))]


def check(item: Item, text: str) -> Dict[str, Any]:
    """{format_ok, correct, parsed, detail}. correct=None — ответ не удалось разобрать."""
    raw = extract_answer(text)
    if raw is None:
        return {"format_ok": False, "correct": False, "parsed": None, "detail": "нет строки «ОТВЕТ:»"}
    try:
        if item.kind == "number":
            try:
                v = safe_eval(raw.replace("%", ""))
            except (ValueError, SyntaxError):
                nums = _numbers(raw)  # «2484 рубля» — одно число с единицей измерения
                if len(nums) != 1:
                    raise
                v = nums[0]
            ok = math.isclose(v, float(item.expected), rel_tol=0, abs_tol=max(item.tol, abs(float(item.expected)) * 1e-9))
        elif item.kind == "fraction":
            s = raw.replace(" ", "").replace("−", "-")
            v = Fraction(s) if re.fullmatch(r"-?\d+/\d+|-?\d+", s) else None
            ok = v == item.expected
            if v is None:  # десятичная запись — не «несократимая дробь», но значение сверяем
                ok = math.isclose(safe_eval(raw), float(item.expected), abs_tol=1e-9)
                return {"format_ok": False, "correct": ok, "parsed": raw, "detail": "ожидалась дробь a/b"}
        elif item.kind == "set":
            v = sorted(_numbers(raw))
            ok = len(v) == len(item.expected) and all(math.isclose(a, b, abs_tol=1e-9) for a, b in zip(v, sorted(item.expected)))
        elif item.kind in ("vector", "matrix"):
            flat = _numbers(raw)
            exp = [c for row in item.expected for c in row] if item.kind == "matrix" else list(item.expected)
            ok = len(flat) == len(exp) and all(math.isclose(a, b, abs_tol=1e-9) for a, b in zip(flat, exp))
        elif item.kind == "expr":
            pts = [-1.7, -0.4, 0.3, 1.1, 2.6]
            ok = all(math.isclose(safe_eval(raw, p), safe_eval(item.expected, p), rel_tol=1e-6, abs_tol=1e-6) for p in pts)
        elif item.kind == "antiderivative":
            pts = [(-1.3, 0.4), (0.2, 1.9), (-2.0, 2.5)]
            ok = all(math.isclose(safe_eval(raw, b) - safe_eval(raw, a),
                                  safe_eval(item.expected, b) - safe_eval(item.expected, a), rel_tol=1e-6, abs_tol=1e-6)
                     for a, b in pts)
        else:
            raise ValueError(item.kind)
    except (ValueError, SyntaxError, ZeroDivisionError, OverflowError, TypeError):
        return {"format_ok": True, "correct": None, "parsed": raw[:120], "detail": "не удалось разобрать ответ"}
    return {"format_ok": True, "correct": bool(ok), "parsed": raw[:120], "detail": None}


def prompt_for(item: Item) -> str:
    fmt = f" Формат ответа: {item.hint}." if item.hint else ""
    return f"{item.prompt}{fmt}"
