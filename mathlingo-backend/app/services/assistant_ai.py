"""
Чубзик 3.0: AI-пояснение поверх детерминированной подсказки
(docs/LEARNING_ASSISTANT.md, раздел «AI-режим»).

* База и запасной вариант — детерминированная подсказка (exam_hints). AI
  только добавляет текст; если AI недоступен, выключен, исчерпан лимит или
  ответ не прошёл проверку — ученик получает обычную подсказку.
* В модель уходят только условие задания, тема, уровень подсказки, число
  попыток и тип ошибки. Имя, email, id ученика не передаются (в журнале
  шлюза — псевдоним).
* Ответ задания в модель НЕ передаётся, а ответ модели проверяется кодом:
  любое число/выражение, равное ответу (в т.ч. 0.25 ≡ 1/4 ≡ 25%), — отказ
  от AI-текста. Это работает и при prompt injection: проверка не зависит
  от того, что «решила» модель.
* Ответ модели — недоверенный текст: HTML и управляющие символы вырезаются,
  длина ограничена; фронтенд выводит его как текст.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Optional

from sqlalchemy.orm import Session

from app.ai import prompts
from app.ai import settings as ai_settings
from app.ai.gateway import Actor, AIUnavailable, Gateway
from app.ai.types import ChatMessage, ChatRequest
from app.models import ExamTask
from app.services import cache, exam_hints

logger = logging.getLogger(__name__)

MAX_TEXT = 600
STAGES = {1: "понятие", 2: "метод", 3: "следующий шаг", 4: "аналогичный пример"}
LANGUAGES = {"ru": "русский", "en": "English", "de": "Deutsch", "zh-Hans": "简体中文"}
_ANSWER_CHARS = re.compile(r"[^0-9A-Za-zА-Яа-яёЁ.,/%+\-−=()^ ]")
_TAG = re.compile(r"<[^>]{0,200}>")
_CTRL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
_NUMBERS = re.compile(r"[-−]?\d+(?:[.,]\d+)?(?:\s*/\s*\d+)?\s*%?")


@dataclass
class AIHint:
    status: str  # ok | disabled | off | restricted | unavailable | limit | filtered
    text: Optional[str] = None
    is_test: bool = False
    fallback_used: bool = False


def sanitize(text: str) -> str:
    t = _CTRL.sub("", text or "")
    t = _TAG.sub("", t).replace("<", "‹").replace(">", "›")
    t = re.sub(r"[*_`#]{2,}", "", t)
    t = re.sub(r"\s+\n", "\n", t).strip()
    if len(t) > MAX_TEXT:
        cut = t[:MAX_TEXT]
        t = cut[: max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "), MAX_TEXT // 2) + 1].strip() + "…"
    return t


def leaks_answer(text: str, answer: Optional[str]) -> bool:
    if not answer:
        return False
    norm = lambda s: re.sub(r"\s+", "", s.lower().replace("−", "-").replace(",", "."))  # noqa: E731
    a = norm(answer)
    if len(a) >= 2 and a in norm(text):
        return True
    for m in _NUMBERS.finditer(text):
        if exam_hints.reveals_answer(m.group(0).replace(" ", ""), answer):
            return True
    return False


def error_type(task: ExamTask, last_answer: Optional[str]) -> str:
    if not last_answer:
        return "нет ответа"
    cleaned = _ANSWER_CHARS.sub("", last_answer)[:60]
    if not cleaned.strip():
        return "неразборчивый ответ"
    if exam_hints._as_fraction(cleaned) is None and exam_hints._as_fraction(task.answer or "") is not None:
        return "ответ не в числовой форме"
    return "неверный ответ"


def _per_task_key(user_id: int, task_id: int) -> str:
    return f"ai:hint:{user_id}:{task_id}"


def ai_hint(db: Session, gateway: Gateway, task: ExamTask, user_id: int, level: int, *,
            attempts: int = 0, last_answer: Optional[str] = None, locale: str = "ru",
            ai_allowed_by_flag: bool = True) -> AIHint:
    cfg = ai_settings.get(db, "assistant")
    mode = cfg["mode"]
    if mode == "off":
        return AIHint("off")
    if mode == "deterministic" or not ai_allowed_by_flag:
        return AIHint("disabled")

    # Не больше N AI-подсказок на задание у ученика (поверх дневного лимита шлюза).
    cap = int(cfg["max_ai_hints_per_task"])
    key = _per_task_key(user_id, task.id)
    try:
        used = int(cache.get_client().get(key) or 0)
    except Exception:
        used = 0
    if used >= cap:
        return AIHint("limit")

    # Постепенное раскрытие обеспечивает сервер: AI-подсказка не может «перепрыгнуть»
    # уровни — уровень для модели не выше последнего выданного + 1.
    lvl_key = f"ai:hintlvl:{user_id}:{task.id}"
    try:
        served = int(cache.get_client().get(lvl_key) or 0)
    except Exception:
        served = 0
    level = max(1, min(int(level), served + 1))
    values = {"language": LANGUAGES.get(locale, "русский"), "level": level, "max_level": exam_hints.MAX_LEVEL,
              "topic": task.topic or "математика", "stage": STAGES.get(level, ""), "attempts": max(0, attempts),
              "error_type": error_type(task, last_answer)}
    system = prompts.system_prompt(db, "assistant.hint", values)
    user_text = f"<task>\n{(task.statement or '')[:3000]}\n</task>"
    if last_answer:
        user_text += f"\n<student_answer>{_ANSWER_CHARS.sub('', last_answer)[:60]}</student_answer>"
    req = ChatRequest(messages=[ChatMessage("user", user_text)], system=system, max_tokens=400, timeout_s=20,
                      thinking=False)
    # Соединение запроса не держим на время обращения к модели (до десятков секунд).
    db.commit()
    try:
        res = gateway.chat(db, "hint", req, Actor("student", user_id))
    except AIUnavailable as e:
        return AIHint("limit" if e.reason == "budget" else "unavailable")
    except Exception:  # любой сбой AI не должен лишать ученика обычной подсказки
        logger.exception("assistant_ai_failed")
        return AIHint("unavailable")
    try:
        cache.get_client().set(key, used + 1, ex=24 * 3600)
        cache.get_client().set(lvl_key, max(served, level), ex=24 * 3600)
    except Exception:
        pass
    text = sanitize(res.text)
    if not text or leaks_answer(text, task.answer):
        return AIHint("filtered", is_test=res.is_test)
    return AIHint("ok", text=text, is_test=res.is_test, fallback_used=res.fallback_used)
