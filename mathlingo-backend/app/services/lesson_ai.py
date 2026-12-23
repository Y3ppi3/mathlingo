"""
ИИ-Чубзик в занятии (ВКР-09, docs/LEARNING_ASSISTANT.md): подсказка к заданию
практики и объяснение неверного ответа. Только по нажатию ученика, отдельным
запросом: проверка ответа и прогресс от модели не зависят.

* Только задания практики опубликованных тем. Диагностика и проверка проходятся
  самостоятельно — сервер им отказывает.
* Подсказке правильный ответ не передаётся, а ответ модели с ним отбрасывается.
  Объяснение ошибки даётся после неверной попытки, когда разбор уже показан.
* Свободного текста ученика в запросе нет: вариант ответа берётся из задания, а
  от числового ответа остаются только математические знаки.
"""
from __future__ import annotations

import html
import logging
import re
from dataclasses import dataclass
from typing import Optional

from sqlalchemy.orm import Session

from app.ai import prompts
from app.ai import settings as ai_settings
from app.ai.gateway import Actor, AIUnavailable, Gateway
from app.ai.types import ChatMessage, ChatRequest
from app.models import Task
from app.services import cache, catalog, exam_hints
from app.services.assistant_ai import LANGUAGES

logger = logging.getLogger(__name__)

PURPOSES = {"hint": "hint", "mistake": "error_analysis"}
PROMPTS = {"hint": "lesson.hint", "mistake": "lesson.mistake"}
MAX_TEXT = 900

# Только настоящие теги: «x < 5 и y > 0» в математике — не разметка.
_TAG = re.compile(r"</?(?:p|br|div|span|strong|b|i|em|u|s|sub|sup|ul|ol|li|code|pre|h[1-6]|table|tbody|thead|tr|td|th|"
                  r"a|img|math|script|style|iframe)\b[^<>]*>", re.IGNORECASE)
_CTRL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
_NOT_MATH = re.compile(r"[^0-9xyzneπ∞√.,/+\-−=()^ ]")
_SUPERSCRIPTS = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹⁻ⁿ", "0123456789-n")
_SUPER_RUN = re.compile(r"[⁰¹²³⁴⁵⁶⁷⁸⁹⁻ⁿ]+")
# «вариант 2», «второй вариант», «option B» — это тоже ответ.
_POINTS_AT_OPTION = re.compile(
    r"(?:вариант\w*|option|antwort(?:möglichkeit)?|选项)\s*(?:№|#)?\s*(?:[1-9]|[a-dа-г])\b"
    r"|(?:перв|втор|трет|четв[её]рт|послед)\w*\s+вариант"
    r"|(?:first|second|third|fourth|last)\s+(?:option|answer|choice)", re.IGNORECASE)


@dataclass
class Reply:
    status: str  # ok | limit | unavailable | filtered
    text: Optional[str] = None
    is_test: bool = False


def plain(value: Optional[str]) -> str:
    """HTML задания — обычным текстом."""
    text = re.sub(r"<sup\b[^<>]*>(.*?)</sup>", r"^\1", value or "", flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"</(?:p|div|li|tr|h[1-6])>|<br\b[^<>]*>", "\n", text, flags=re.IGNORECASE)
    text = html.unescape(_TAG.sub("", text))
    return re.sub(r"\n{3,}", "\n\n", re.sub(r"[ \t]+", " ", _CTRL.sub("", text))).strip()


_LATEX_SYMBOLS = {
    "cdot": "·", "times": "×", "div": "÷", "pm": "±", "int": "∫", "sum": "Σ", "infty": "∞", "to": "→",
    "rightarrow": "→", "neq": "≠", "ne": "≠", "leq": "≤", "le": "≤", "geq": "≥", "ge": "≥", "approx": "≈",
    "prime": "′", "pi": "π", "Delta": "Δ", "left": "", "right": "", "quad": " ", "qquad": " ",
}
_LATEX_FRAC = re.compile(r"\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}")
_LATEX_SQRT = re.compile(r"\\sqrt\s*\{([^{}]*)\}")


def _wrap(part: str) -> str:
    """Скобки только вокруг составного: x^5/5, но (n+1)/2 и x^(n-1)."""
    part = part.strip()
    return part if re.fullmatch(r"[-−]?[\w′'.]+(?:\^[-−]?\w+)?|\([^()]*\)", part) else f"({part})"


def from_latex(text: str) -> str:
    """Модели пишут формулы в LaTeX вопреки просьбе, а на экране — простой текст.
    Заодно фильтр ответа видит «x^5/5», а не «\\frac{x^5}{5}»."""
    text = re.sub(r"\\[()\[\]]|\$", "", text)
    text = re.sub(r"\\[,;:!]", " ", text)
    text = re.sub(r"\\([A-Za-z]+)", lambda m: _LATEX_SYMBOLS.get(m.group(1), m.group(0)), text)
    # Изнутри наружу: степень в числителе раскрывается раньше самой дроби.
    for _ in range(4):
        before = text
        text = re.sub(r"([\^_])\{([^{}]*)\}", lambda m: m.group(1) + _wrap(m.group(2)), text)
        text = _LATEX_FRAC.sub(lambda m: f"{_wrap(m.group(1))}/{_wrap(m.group(2))}", text)
        text = _LATEX_SQRT.sub(lambda m: "√" + _wrap(m.group(1)), text)
        if text == before:
            break
    return re.sub(r"\\([A-Za-z]+|[{}])", r"\1", text)


def clean_reply(text: str) -> str:
    """Ответ модели — недоверенный текст; фронтенд выводит его только как текст."""
    result = re.sub(r"[*_`#]{2,}", "", _TAG.sub("", from_latex(_CTRL.sub("", text or ""))))
    result = re.sub(r"\s+\n", "\n", result).strip()
    if len(result) > MAX_TEXT:
        cut = result[:MAX_TEXT]
        result = cut[: max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "), MAX_TEXT // 2) + 1].strip() + "…"
    return result


def _norm(text: str) -> str:
    text = _SUPER_RUN.sub(lambda m: "^" + m.group(0).translate(_SUPERSCRIPTS), text.lower())
    text = text.replace("−", "-").replace(",", ".").replace("′", "'")
    return re.sub(r"[\s·*$\\{}]+", "", text)


def option_text(task: Task, index: Optional[str]) -> Optional[str]:
    options = task.options or []
    if index is None or not index.strip().isdigit() or int(index) >= len(options):
        return None
    return plain(str(options[int(index)]))


def _reveals_number(answer: str, text: str) -> bool:
    """Число из реплики, равное ответу в любой записи: 0,5 ≡ 1/2 ≡ 50%."""
    numbers = re.finditer(r"[-−]?\d+(?:[.,]\d+)?(?:\s*/\s*\d+)?\s*%?", text)
    return any(exam_hints.reveals_answer(m.group(0).replace(" ", "").replace("−", "-"), answer) for m in numbers)


def leaks(task: Task, text: str) -> bool:
    if task.answer_type != "multiple_choice":
        answer = (task.correct_answer or "").strip()
        compact = _norm(answer)
        return (len(compact) >= 2 and compact in _norm(text)) or _reveals_number(answer, text)
    if _POINTS_AT_OPTION.search(text):
        return True
    answer = option_text(task, task.correct_answer) or ""
    haystack = _norm(text)
    # «f′(x) = 4x³» выдаёт и одна правая часть, «x⁵/5 + C» — и запись без константы.
    for part in (answer, answer.rsplit("=", 1)[-1].strip()):
        compact = _norm(part)
        if any(len(form) >= 2 and form in haystack for form in (compact, re.sub(r"\+[cс]$", "", compact))):
            return True
        if part and _reveals_number(part, text):
            return True
    return False


def practice_task(db: Session, task_id: int) -> Optional[Task]:
    """Задание практики доступной темы — единственное, с чем помогает Чубзик."""
    task = db.get(Task, task_id)
    if task is None or task.status != "published" or task.archived_at is not None or task.task_group_id is None:
        return None
    for skill, _, entry, _ in catalog.available(db):
        if entry.practice_group_id == task.task_group_id:
            diagnostic = catalog.active_diagnostic(db, skill.id)
            return None if diagnostic and task.id in diagnostic.task_ids else task
    return None


def explanation(task: Task) -> Optional[str]:
    text = task.description or ""
    return plain(text[len(Task.EXPLANATION_PREFIX):]) if text.startswith(Task.EXPLANATION_PREFIX) else None


def student_answer(task: Task, answer: str) -> str:
    if task.answer_type == "multiple_choice":
        return option_text(task, answer) or ""
    return _NOT_MATH.sub("", answer.lower())[:40].strip()


def _message(task: Task, action: str, answer: Optional[str]) -> str:
    lines = [task.title or "", plain(task.content)]
    if task.answer_type == "multiple_choice":
        lines.append("Варианты:\n" + "\n".join(f"- {plain(str(o))}" for o in task.options or []))
    message = "<task>\n" + "\n".join(line for line in lines if line)[:3000] + "\n</task>"
    if action == "mistake":
        right = option_text(task, task.correct_answer) if task.answer_type == "multiple_choice" else task.correct_answer
        message += f"\n<student_answer>{student_answer(task, answer or '')}</student_answer>"
        message += f"\n<correct_answer>{right}</correct_answer>"
        if explanation(task):
            message += f"\n<explanation>{explanation(task)[:1500]}</explanation>"
    return message


def _count_key(user_id: int, task_id: int) -> str:
    return f"ai:lesson:{user_id}:{task_id}"


def ask(db: Session, gateway: Gateway, task: Task, user_id: int, action: str, *,
        answer: Optional[str] = None, locale: str = "ru") -> Reply:
    cap = int(ai_settings.get(db, "assistant")["max_ai_hints_per_task"])
    key = _count_key(user_id, task.id)
    try:
        used = int(cache.get_client().get(key) or 0)
    except Exception:
        used = 0
    if used >= cap:
        return Reply("limit")
    system = prompts.system_prompt(db, PROMPTS[action], {"language": LANGUAGES.get(locale, "русский")})
    request = ChatRequest(messages=[ChatMessage("user", _message(task, action, answer))], system=system,
                          max_tokens=500, timeout_s=20, thinking=False)
    hidden = action == "hint"
    probe = (task.answer_type, task.correct_answer, task.options)
    # Соединение запроса не держим на время обращения к модели (до десятков секунд).
    db.commit()
    try:
        result = gateway.chat(db, PURPOSES[action], request, Actor("student", user_id))
    except AIUnavailable as e:
        return Reply("limit" if e.reason == "budget" else "unavailable")
    except Exception:  # любой сбой модели не мешает занятию
        logger.exception("lesson_ai_failed")
        return Reply("unavailable")
    try:
        cache.get_client().set(key, used + 1, ex=24 * 3600)
    except Exception:
        pass
    text = clean_reply(result.text)
    if not text:
        return Reply("unavailable", is_test=result.is_test)
    if hidden and leaks(Task(answer_type=probe[0], correct_answer=probe[1], options=probe[2]), text):
        return Reply("filtered", is_test=result.is_test)
    return Reply("ok", text=text, is_test=result.is_test)
