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


def _group_step(db: Session, user_id: int, group_id: int) -> dict:
    task_ids = catalog.published_task_ids(db, Task.task_group_id == group_id)
    # Засчитывается первый ответ на задание: повторы его не меняют.
    first: dict[int, bool] = {}
    rows = (db.query(Attempt.content_id, Attempt.is_correct)
            .filter(Attempt.user_id == user_id, Attempt.content_type == "task",
                    Attempt.content_id.in_(task_ids))
            .order_by(Attempt.id).all())
    for task_id, is_correct in rows:
        first.setdefault(task_id, is_correct)
    done = len(first) == len(task_ids)
    return {
        "group_id": group_id, "total": len(task_ids), "done": done,
        "answered_task_ids": sorted(first),
        # Итог — только после всего набора.
        "correct": sum(first.values()) if done else None,
    }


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


def overview(db: Session, user: User) -> dict:
    skills = []
    for skill, subject, entry, requires in catalog.available(db):
        diagnostic = _diagnostic_step(db, user.id, skill.id)
        steps = {
            "diagnostic": diagnostic,
            "practice": _group_step(db, user.id, entry.practice_group_id),
            "recheck": _group_step(db, user.id, entry.recheck_group_id),
        }
        correct = steps["recheck"]["correct"]
        steps["recheck"]["passed"] = None if correct is None else correct >= entry.min_correct
        skills.append({
            "skill_id": skill.id, "subject_id": subject.id, "subject_name": subject.name,
            "code": skill.code, "name": skill.name, "requires": requires,
            "meta": _meta(db, skill, entry, requires),
            **steps,
            "next": next((name for name in STEPS if not steps[name]["done"]), None),
        })
    return {"assignment": teacher_assignment(db, user) if skills else None, "skills": skills}
