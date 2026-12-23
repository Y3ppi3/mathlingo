"""
Онбординг ученика (ВКР-04, docs/ONBOARDING.md): какие навыки можно предложить
и как из ответов и попыток получается план.

План не хранится. build_plan — чистая функция от ответов, состояния наборов,
сегодняшней даты и уже сделанного сегодня: пройденное выпадает из плана само,
повторный расчёт ничего не дублирует. Несданная проверка возвращает практику и
проверку. Предлагаются только опубликованные темы каталога (docs/CATALOG.md) — те же,
что у учебного пилота. План идёт в порядке предпосылок.
"""
from datetime import date, datetime, time, timedelta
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


def _set_state(db: Session, step: dict) -> dict:
    return {"done": step["done"], "seconds": _remaining_seconds(db, step)}


def _retry_state(db: Session, retry: Optional[dict]) -> Optional[dict]:
    if retry is None:
        return None
    return {"failed": retry["previous"], "practice": _set_state(db, retry["practice"]),
            "recheck": {**_set_state(db, retry["recheck"]), "passed": retry["recheck"]["passed"]}}


def spent_today(db: Session, chosen: list[dict], counted: set[int], today: date, utc_offset: int) -> int:
    """
    Сколько секунд плана ученик уже сделал сегодня по своим часам: оценки заданий
    выбранных тем по засчитанным попыткам. counted из skill_states — первый ответ
    на задание в каждом круге: повтор внутри круга не добавляет времени, а
    пересдача добавляет.
    """
    start = datetime.combine(today, time()) - timedelta(minutes=utc_offset)
    group_ids = [group_id for skill in chosen for group_id in skill["group_ids"]]
    rows = (db.query(Task.estimated_time_seconds).select_from(Attempt)
            .join(Task, Task.id == Attempt.content_id)
            .filter(Attempt.id.in_(counted), Task.task_group_id.in_(group_ids),
                    Attempt.created_at >= start, Attempt.created_at < start + timedelta(days=1)).all())
    return sum(seconds or DEFAULT_TASK_SECONDS for (seconds,) in rows)


def skill_states(db: Session, user: User, counted: Optional[set[int]] = None) -> list[dict]:
    """Навыки с готовыми наборами в порядке каталога и что ученик в них прошёл."""
    out = []
    for skill in pilot.overview(db, user, counted)["skills"]:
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
            "practice": _set_state(db, skill["practice"]),
            "recheck": {**_set_state(db, skill["recheck"]), "passed": skill["recheck"]["passed"]},
            "retry": _retry_state(db, skill["retry"]),
            "group_ids": [skill["practice"]["group_id"], skill["recheck"]["group_id"]],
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


def _wants_check(profile: dict) -> bool:
    return not (profile["motive"] == "topic" and profile["result"] == "practice")


def _closed(skill: dict) -> bool:
    """Проверка сдана — с первого раза или при пересдаче."""
    retry = skill.get("retry")
    return skill["recheck"]["passed"] is True or bool(retry and retry["recheck"]["passed"] is True)


def _failed_check(profile: dict, skill: dict) -> bool:
    return _wants_check(profile) and skill.get("retry") is not None and not _closed(skill)


def chosen_skills(profile: dict, skills: list[dict]) -> list[dict]:
    """
    Названные темы и пробелы по их предпосылкам, в порядке каталога.
    Предпосылки проверяются, только если в самой теме были ошибки или не сдана
    проверка: так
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
        if not skill["diagnostic"]["done"] or not (_errors(skill) or _failed_check(profile, skill)):
            continue
        for required in skill["requires"]:
            found = by_id.get(required)
            if found is None or required in seen:
                continue
            seen.add(required)
            queue.append(found)
            # Сданную предпосылку повторно не назначаем.
            diagnostic = found["diagnostic"]
            troubled = diagnostic["done"] and (_errors(found) or _failed_check(profile, found))
            if not diagnostic["done"] or (troubled and not _closed(found)):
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


def _skips_practice(profile: dict, skill: dict) -> bool:
    # Пропускать практику можно только тогда, когда за ней идёт проверка.
    errors = skill["diagnostic"]["total"] - skill["diagnostic"]["correct"]
    return (_wants_check(profile) and not skill.get("retry") and not skill["practice"]["done"]
            and errors <= SKIP_PRACTICE_ERRORS[profile["level"]])


def _items(profile: dict, skill: dict) -> list[tuple[str, dict]]:
    found = []
    if _wants_check(profile) and skill.get("retry"):  # после провала идёт текущий круг
        retry = skill["retry"]
        skill = {**skill, "practice": retry["practice"], "recheck": retry["recheck"], "repeat": True}
    if not skill["practice"]["done"] and not _skips_practice(profile, skill):
        found.append(("practice", skill))
    if _wants_check(profile) and not skill["recheck"]["done"]:
        found.append(("recheck", skill))
    return found


def _pack(items: list[tuple[str, dict]], minutes: int, split_checks: bool, spent: int = 0) -> list[list[dict]]:
    """
    Разложить задания по дням, начиная с сегодняшнего: в день не больше выбранных
    минут (но хотя бы одно задание). spent — сделано сегодня: этот остаток дня
    может остаться пустым.
    """
    days: list[list[dict]] = [[]] if spent and items else []
    used, previous = spent, None
    for kind, skill in items:
        for seconds in skill[kind]["seconds"]:
            boundary = split_checks and previous == "practice" and kind == "recheck"
            if not days or boundary or used + seconds > minutes * 60:
                days.append([])
                used = 0
            lessons = days[-1]
            if not lessons or (lessons[-1]["skill_id"], lessons[-1]["kind"]) != (skill["skill_id"], kind):
                lessons.append({"skill_id": skill["skill_id"], "subject_id": skill["subject_id"],
                                "name": skill["name"], "kind": kind, "retry": bool(skill.get("repeat")),
                                "tasks": 0, "seconds": 0})
            lessons[-1]["tasks"] += 1
            lessons[-1]["seconds"] += seconds
            used += seconds
            previous = kind
    return days


def _minutes(seconds: int) -> int:
    return max(1, -(-seconds // 60))


def _status(profile: dict, skill: dict) -> str:
    if _failed_check(profile, skill):  # в плане снова практика и проверка
        return "not_passed"
    if _items(profile, skill):
        return "planned"
    if not _wants_check(profile):
        return "practised"
    return "passed"


def build_plan(profile: dict, skills: list[dict], today: date, spent: int = 0) -> dict:
    """skills — выбранные навыки с пройденной диагностикой, в порядке каталога."""
    ordered = in_order(skills, profile["motive"] in ("gaps", "exam"))  # слабые навыки — в начало

    later: list[str] = []
    planned = ordered
    if profile["motive"] == "interest":  # ближайший достижимый результат — один навык
        open_skills = [s for s in ordered if _items(profile, s)]
        planned, later = open_skills[:1], [s["name"] for s in open_skills[1:]]

    per_skill = [_items(profile, s) for s in planned]
    items = [item for found in per_skill for item in found]
    failed = {s["skill_id"] for s in ordered if _failed_check(profile, s)}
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
    days = _pack(items, profile["daily_minutes"], split, spent)
    # Отдельный день для проверок — удобство; он не должен создавать конфликт срока.
    if split and len(days) > available:
        days = _pack(items, profile["daily_minutes"], False, spent)
    total = sum(sum(skill[kind]["seconds"]) for kind, skill in items)

    conflict = None
    offsets = list(range(len(days)))
    if available is not None and len(days) > available:
        needed = profile["daily_minutes"] + 1
        while len(_pack(items, needed, False, spent)) > available:
            needed += 1
        conflict = {"deadline": deadline.isoformat(), "minutes_needed": needed}
    elif exam and available is not None and len(days) > 1:  # распределить до срока
        offsets = [round(i * (available - 1) / (len(days) - 1)) for i in range(len(days))]

    calendar = [{
        "date": (today + timedelta(days=offset)).isoformat(),
        "minutes": _minutes(sum(l["seconds"] for l in lessons)),
        "lessons": [{**{k: v for k, v in l.items() if k != "seconds"}, "minutes": _minutes(l["seconds"])}
                    for l in lessons],
    } for offset, lessons in zip(offsets, days) if lessons]

    next_lesson: Optional[dict] = None
    if items:
        kind, skill = items[0]
        next_lesson = {"skill_id": skill["skill_id"], "subject_id": skill["subject_id"], "name": skill["name"],
                       "kind": kind, "retry": bool(skill.get("repeat")),
                       "skip_practice": kind == "recheck" and not skill.get("repeat") and not skill["practice"]["done"]}

    last_day = (today + timedelta(days=6)).isoformat()
    week = [day for day in calendar if day["date"] <= last_day]
    return {
        "next": next_lesson,
        "week": week,
        "today_minutes": _minutes(spent) if spent else 0,
        # Норма выбрана: следующее занятие по плану не сегодня, но начать его можно.
        "today_done": bool(spent and calendar and calendar[0]["date"] > today.isoformat()),
        "next_date": calendar[0]["date"] if calendar else None,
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
            "check": s["retry"]["failed"] if s["skill_id"] in failed else None,
            "review": s["prerequisites"] if s["diagnostic"]["correct"] < s["diagnostic"]["total"] else [],
        } for s in ordered],
    }
