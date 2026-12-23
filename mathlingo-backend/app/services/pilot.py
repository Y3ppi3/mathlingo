"""
Учебный пилот (docs/ADAPTIVE_LEARNING.md): темы каталога (docs/CATALOG.md) и что
ученик в них уже прошёл. Порядок шагов фиксированный — диагностика → практика →
повторная проверка.

Наборы content_packs/pilot_*.json грузит scripts/load_pilot_content.py; он же
заводит для тем записи каталога. Предлагаются только опубликованные темы с
целым покрытием, откуда бы они ни пришли.
"""
from pathlib import Path
from typing import Optional

from sqlalchemy.orm import Session

from app.models import Attempt, CatalogSkill, Skill, Task, User
from app.services import catalog, learning

PACK_DIR = Path(__file__).resolve().parents[2] / "content_packs"


def pack_paths() -> list[Path]:
    return sorted(PACK_DIR.glob("pilot_*.json"))


GROUP_SETS = {"practice": "практика", "recheck": "повторная проверка"}
STEPS = ("diagnostic", "practice", "recheck")


def group_name(skill_name: str, set_name: str) -> str:
    return f"Пилот · {skill_name} · {GROUP_SETS[set_name]}"


def _diagnostic_step(db: Session, user_id: int, skill_id: int) -> dict:
    diagnostic = catalog.active_diagnostic(db, skill_id)
    done = db.query(Attempt.id).filter(
        Attempt.user_id == user_id, Attempt.content_type == "diagnostic",
        Attempt.content_id == diagnostic.id).first() is not None
    return {"diagnostic_id": diagnostic.id, "total": len(diagnostic.task_ids), "done": done}


def _set_answers(db: Session, user_id: int, group_id: int) -> tuple[list[int], list]:
    """Задания набора и все ответы ученика на них по порядку."""
    task_ids = catalog.published_task_ids(db, Task.task_group_id == group_id)
    rows = (db.query(Attempt.id, Attempt.content_id, Attempt.is_correct)
            .filter(Attempt.user_id == user_id, Attempt.content_type == "task",
                    Attempt.content_id.in_(task_ids))
            .order_by(Attempt.id).all())
    return task_ids, rows


def _pass_through(group_id: int, task_ids: list[int], rows: list, after: int = 0,
                  counted: Optional[set[int]] = None) -> tuple[dict, Optional[int]]:
    """
    Один проход по набору: засчитывается первый ответ на задание после попытки
    after. Второе значение — попытка, завершившая проход (или None). В counted
    складываются засчитанные попытки: по ним считается сделанное за день.
    """
    first: dict[int, bool] = {}
    finished = None
    for attempt_id, task_id, is_correct in rows:
        if attempt_id > after and task_id not in first:
            first[task_id] = is_correct
            if counted is not None:
                counted.add(attempt_id)
            if len(first) == len(task_ids):
                finished = attempt_id
    done = len(first) == len(task_ids)
    return {
        "group_id": group_id, "total": len(task_ids), "done": done,
        "answered_task_ids": sorted(first),
        # Итог — только после всего набора.
        "correct": sum(first.values()) if done else None,
    }, finished


def _with_result(check: dict, min_correct: int) -> dict:
    correct = check["correct"]
    return {**check, "passed": None if correct is None else correct >= min_correct}


def _retry(practice: tuple, check: tuple, failed: dict, failed_at: int, min_correct: int,
           counted: Optional[set[int]]) -> tuple[dict, Optional[int]]:
    """
    После несданной проверки: снова вся практика, затем проверка заново — и так
    до сдачи. Круги считаются по порядку попыток, отдельно не хранятся.
    practice и check — (group_id, task_ids, rows). Второе значение — попытка, на
    которой проверка сдана (или None).
    """
    attempt = 2
    while True:
        repeat, repeated_at = _pass_through(*practice, after=failed_at, counted=counted)
        if repeated_at is None:  # практика круга не закончена: ответы на проверку не считаются
            again, again_at = _pass_through(check[0], check[1], [])
        else:
            again, again_at = _pass_through(*check, after=repeated_at, counted=counted)
        again = _with_result(again, min_correct)
        if again["passed"] is not False:
            return ({"attempt": attempt, "previous": {"correct": failed["correct"], "total": failed["total"]},
                     "practice": repeat, "recheck": again}, again_at if again["passed"] else None)
        failed, failed_at, attempt = again, again_at, attempt + 1


def steps_of(practice: tuple, check: tuple, min_correct: int,
             counted: Optional[set[int]] = None) -> tuple[dict, dict, Optional[dict], Optional[int]]:
    """
    Практика, первая проверка, круг пересдачи и попытка, которой проверка сдана.
    practice и check — (group_id, task_ids, rows).
    """
    first, finished_at = _pass_through(*check, counted=counted)
    result = _with_result(first, min_correct)
    practised = _pass_through(*practice, counted=counted)[0]
    if result["passed"] is not False:
        return practised, result, None, finished_at if result["passed"] else None
    retry, passed_at = _retry(practice, check, result, finished_at, min_correct, counted)
    return practised, result, retry, passed_at


def passing_attempt(db: Session, user_id: int, entry: CatalogSkill) -> Optional[int]:
    """Попытка, которой ученик впервые сдал проверку темы, с первого раза или при пересдаче."""
    practice = (entry.practice_group_id, *_set_answers(db, user_id, entry.practice_group_id))
    check = (entry.recheck_group_id, *_set_answers(db, user_id, entry.recheck_group_id))
    return steps_of(practice, check, entry.min_correct)[3]


def _meta(db: Session, skill: Skill, entry: CatalogSkill, requires: list[int]) -> dict:
    stored = entry.meta or {}
    names = [db.get(Skill, i).name for i in requires]
    diagnostic = catalog.active_diagnostic(db, skill.id)
    ids = list(diagnostic.task_ids)
    ids += catalog.published_task_ids(db, Task.task_group_id.in_([entry.practice_group_id, entry.recheck_group_id]))
    seconds = sum(s or 0 for (s,) in db.query(Task.estimated_time_seconds).filter(Task.id.in_(ids)))
    return {
        "prerequisites": names + [p for p in stored.get("prerequisites", []) if p not in names],
        "min_correct": entry.min_correct,
        # Формулировка из набора годится, пока редактор не изменил сам критерий.
        "criterion": stored.get("criterion") if stored.get("min_correct") == entry.min_correct else None,
        "minutes": max(1, round(seconds / 60)),
        "course": stored.get("course"),
        "explorer": stored.get("explorer"),
    }


def teacher_assignment(db: Session, user: User) -> Optional[dict]:
    for assignment in learning.assignments_for(db, user):
        view = learning.assignment_view(db, assignment, user.id)
        if view["status"] == "active":
            return {"id": view["id"], "title": view["title"], "due_at": view["due_at"]}
    return None


def overview(db: Session, user: User, counted: Optional[set[int]] = None) -> dict:
    skills = []
    for skill, subject, entry, requires in catalog.available(db):
        diagnostic = _diagnostic_step(db, user.id, skill.id)
        practice = (entry.practice_group_id, *_set_answers(db, user.id, entry.practice_group_id))
        check = (entry.recheck_group_id, *_set_answers(db, user.id, entry.recheck_group_id))
        practised, recheck, retry, _ = steps_of(practice, check, entry.min_correct, counted)
        steps = {"diagnostic": diagnostic, "practice": practised, "recheck": recheck}
        skills.append({
            "skill_id": skill.id, "subject_id": subject.id, "subject_name": subject.name,
            "code": skill.code, "name": skill.name, "requires": requires,
            "meta": _meta(db, skill, entry, requires),
            **steps,
            "retry": retry,
            "next": next((name for name in STEPS if not steps[name]["done"]), None),
        })
    return {"assignment": teacher_assignment(db, user) if skills else None, "skills": skills}
