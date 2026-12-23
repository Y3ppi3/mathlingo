"""
Онбординг ученика (ВКР-04, docs/ONBOARDING.md): какие навыки можно предложить
и как из ответов и попыток получается план.

План не хранится. build_plan — чистая функция от ответов, состояния наборов и
сегодняшней даты: пройденное выпадает из плана само, повторный расчёт ничего не
дублирует. Предлагаются только опубликованные темы каталога (docs/CATALOG.md) — те же,
что у учебного пилота. План идёт в порядке предпосылок.
"""
from datetime import date, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.models import Attempt, Task, User
from app.services import pilot

DEFAULT_TASK_SECONDS = 120
# Сколько ошибок диагностики ещё позволяют пропустить практику и идти на проверку.
SKIP_PRACTICE_ERRORS = {"beginner": -1, "intermediate": 0, "confident": 1}


def _diagnostic_correct(db: Session, user_id: int, diagnostic_id: int, total: int) -> int:
    # Засчитывается первое прохождение: пересдача план не меняет.
    rows = (db.query(Attempt.is_correct)
            .filter(Attempt.user_id == user_id, Attempt.content_type == "diagnostic",
                    Attempt.content_id == diagnostic_id)
            .order_by(Attempt.id).limit(total).all())
    return sum(1 for (correct,) in rows if correct)


def _remaining_seconds(db: Session, step: dict) -> list[int]:
    """Оценка длительности каждого ещё не отвеченного задания набора."""
    answered = set(step["answered_task_ids"])
    rows = (db.query(Task.id, Task.estimated_time_seconds)
            .filter(Task.task_group_id == step["group_id"], Task.status == "published",
                    Task.archived_at.is_(None))
            .order_by(Task.id).all())
    return [seconds or DEFAULT_TASK_SECONDS for task_id, seconds in rows if task_id not in answered]


def skill_states(db: Session, user: User) -> list[dict]:
    """Навыки с готовыми наборами в порядке каталога и что ученик в них прошёл."""
    out = []
    for skill in pilot.overview(db, user)["skills"]:
        diagnostic = skill["diagnostic"]
        out.append({
            "skill_id": skill["skill_id"], "subject_id": skill["subject_id"],
            "subject_name": skill["subject_name"], "name": skill["name"],
            "prerequisites": skill["meta"]["prerequisites"], "requires": skill["requires"],
            "diagnostic": {
                "done": diagnostic["done"], "total": diagnostic["total"],
                "correct": _diagnostic_correct(db, user.id, diagnostic["diagnostic_id"], diagnostic["total"])
                if diagnostic["done"] else 0,
            },
            "practice": {"done": skill["practice"]["done"],
                         "seconds": _remaining_seconds(db, skill["practice"])},
            "recheck": {"done": skill["recheck"]["done"], "passed": skill["recheck"]["passed"],
                        "seconds": _remaining_seconds(db, skill["recheck"])},
        })
    return out


def _goal(profile: dict, skills: list[dict]) -> list[dict]:
    """Темы, которые назвал ученик."""
    if profile["motive"] in ("exam", "topic"):
        wanted = set(profile["skill_ids"])
        return [s for s in skills if s["skill_id"] in wanted]
    if profile["subject_id"] is not None:
        return [s for s in skills if s["subject_id"] == profile["subject_id"]]
    return list(skills)


def _errors(skill: dict) -> int:
    return skill["diagnostic"]["total"] - skill["diagnostic"]["correct"]


def chosen_skills(profile: dict, skills: list[dict]) -> list[dict]:
    """
    Названные темы и пробелы по их предпосылкам, в порядке каталога.
    Предпосылки проверяются, только если в самой теме были ошибки: так
    диагностика остаётся короткой. Пока диагностика не пройдена, тема тоже в
    списке — её и предложат пройти.
    """
    by_id = {s["skill_id"]: s for s in skills}
    goal = _goal(profile, skills)
    wanted = {s["skill_id"] for s in goal}
    queue = list(goal)
    seen = set(wanted)
    while queue:
        skill = queue.pop()
        if not skill["diagnostic"]["done"] or not _errors(skill):
            continue
        for required in skill["requires"]:
            found = by_id.get(required)
            if found is None or required in seen:
                continue
            seen.add(required)
            queue.append(found)
            # Сданную предпосылку повторно не назначаем.
            diagnostic = found["diagnostic"]
            if not diagnostic["done"] or (_errors(found) and found["recheck"]["passed"] is not True):
                wanted.add(required)
    return [s for s in skills if s["skill_id"] in wanted]


def in_order(skills: list[dict], weakest_first: bool) -> list[dict]:
    """
    Порядок предпосылок; среди тем, доступных одновременно, — сначала слабые
    (если просили), затем порядок каталога.
    """
    present = {s["skill_id"] for s in skills}
    left = [(s["diagnostic"]["correct"] / s["diagnostic"]["total"] if weakest_first else 0, i, s)
            for i, s in enumerate(skills)]
    done: set[int] = set()
    out = []
    while left:
        ready = [item for item in left if all(r in done or r not in present for r in item[2]["requires"])]
        item = min(ready or left, key=lambda item: item[:2])  # цикл невозможен, но не зависаем
        left.remove(item)
        done.add(item[2]["skill_id"])
        out.append(item[2])
    return out


def _wants_check(profile: dict) -> bool:
    return not (profile["motive"] == "topic" and profile["result"] == "practice")


def _skips_practice(profile: dict, skill: dict) -> bool:
    # Пропускать практику можно только тогда, когда за ней идёт проверка.
    errors = skill["diagnostic"]["total"] - skill["diagnostic"]["correct"]
    return (_wants_check(profile) and not skill["practice"]["done"]
            and errors <= SKIP_PRACTICE_ERRORS[profile["level"]])


def _items(profile: dict, skill: dict) -> list[tuple[str, dict]]:
    found = []
    if not skill["practice"]["done"] and not _skips_practice(profile, skill):
        found.append(("practice", skill))
    if _wants_check(profile) and not skill["recheck"]["done"]:
        found.append(("recheck", skill))
    return found


def _pack(items: list[tuple[str, dict]], minutes: int, split_checks: bool) -> list[list[dict]]:
    """Разложить задания по дням: в день не больше выбранных минут (но хотя бы одно задание)."""
    days: list[list[dict]] = []
    used, previous = 0, None
    for kind, skill in items:
        for seconds in skill[kind]["seconds"]:
            boundary = split_checks and previous == "practice" and kind == "recheck"
            if not days or boundary or used + seconds > minutes * 60:
                days.append([])
                used = 0
            lessons = days[-1]
            if not lessons or (lessons[-1]["skill_id"], lessons[-1]["kind"]) != (skill["skill_id"], kind):
                lessons.append({"skill_id": skill["skill_id"], "subject_id": skill["subject_id"],
                                "name": skill["name"], "kind": kind, "tasks": 0, "seconds": 0})
            lessons[-1]["tasks"] += 1
            lessons[-1]["seconds"] += seconds
            used += seconds
            previous = kind
    return days


def _minutes(seconds: int) -> int:
    return max(1, -(-seconds // 60))


def _status(profile: dict, skill: dict) -> str:
    if _items(profile, skill):
        return "planned"
    if not _wants_check(profile):
        return "practised"
    return "not_passed" if skill["recheck"]["passed"] is False else "passed"


def build_plan(profile: dict, skills: list[dict], today: date) -> dict:
    """skills — выбранные навыки с пройденной диагностикой, в порядке каталога."""
    ordered = in_order(skills, profile["motive"] in ("gaps", "exam"))  # слабые навыки — в начало

    later: list[str] = []
    planned = ordered
    if profile["motive"] == "interest":  # ближайший достижимый результат — один навык
        open_skills = [s for s in ordered if _items(profile, s)]
        planned, later = open_skills[:1], [s["name"] for s in open_skills[1:]]

    per_skill = [_items(profile, s) for s in planned]
    items = [item for found in per_skill for item in found]
    exam = profile["motive"] == "exam"
    if exam:  # сначала вся практика, проверки ближе к сроку
        items.sort(key=lambda item: item[0] == "recheck")

    deadline = profile["deadline"]
    # Прошедший срок не считается сроком: план строится без него, ученик меняет цель.
    passed = deadline is not None and deadline < today
    if passed:
        deadline = None
    # В день экзамена заниматься уже поздно; у остальных сроков этот день — рабочий.
    available = max((deadline - today).days + (0 if exam else 1), 1) if deadline else None
    split = exam and available is not None and available > 1
    days = _pack(items, profile["daily_minutes"], split)
    # Отдельный день для проверок — удобство; он не должен создавать конфликт срока.
    if split and len(days) > available:
        days = _pack(items, profile["daily_minutes"], False)
    total = sum(sum(skill[kind]["seconds"]) for kind, skill in items)

    conflict = None
    offsets = list(range(len(days)))
    if available is not None and len(days) > available:
        needed = profile["daily_minutes"] + 1
        while len(_pack(items, needed, False)) > available:
            needed += 1
        conflict = {"deadline": deadline.isoformat(), "minutes_needed": needed}
    elif exam and available is not None and len(days) > 1:  # распределить до срока
        offsets = [round(i * (available - 1) / (len(days) - 1)) for i in range(len(days))]

    calendar = [{
        "date": (today + timedelta(days=offset)).isoformat(),
        "minutes": _minutes(sum(l["seconds"] for l in lessons)),
        "lessons": [{**{k: v for k, v in l.items() if k != "seconds"}, "minutes": _minutes(l["seconds"])}
                    for l in lessons],
    } for offset, lessons in zip(offsets, days)]

    next_lesson: Optional[dict] = None
    if items:
        kind, skill = items[0]
        next_lesson = {"skill_id": skill["skill_id"], "subject_id": skill["subject_id"], "name": skill["name"],
                       "kind": kind, "skip_practice": kind == "recheck" and not skill["practice"]["done"]}

    week = [day for offset, day in zip(offsets, calendar) if offset < 7]
    return {
        "next": next_lesson,
        "week": week,
        "week_minutes": sum(day["minutes"] for day in week),
        "total_minutes": _minutes(total) if total else 0,
        "finish_date": calendar[-1]["date"] if calendar else None,
        "conflict": conflict,
        "deadline_passed": passed,
        "later": later,
        "skills": [{
            "skill_id": s["skill_id"], "name": s["name"], "status": _status(profile, s),
            "correct": s["diagnostic"]["correct"], "total": s["diagnostic"]["total"],
            "practice_skipped": _skips_practice(profile, s),
            "review": s["prerequisites"] if s["diagnostic"]["correct"] < s["diagnostic"]["total"] else [],
        } for s in ordered],
    }
