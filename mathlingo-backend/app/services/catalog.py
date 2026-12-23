"""
Каталог тем для учебных планов (ВКР-01, docs/CATALOG.md): что должно быть у темы
и какие темы сейчас можно предлагать ученику.

«Тема» — Skill. Одна функция problems() служит и публикации, и админке, и
загрузчику наборов, и чтению плана: если после публикации задание ушло в архив,
тема перестаёт предлагаться, а не остаётся с непроходимой проверкой.
"""
from datetime import datetime
from typing import Optional

from sqlalchemy.orm import Session

from app.models import CatalogSkill, Diagnostic, Skill, SkillPrerequisite, Subject, Task


def published_task_ids(db: Session, *criteria) -> list[int]:
    rows = (db.query(Task.id)
            .filter(Task.status == "published", Task.archived_at.is_(None), *criteria)
            .order_by(Task.id).all())
    return [r[0] for r in rows]


def active_diagnostic(db: Session, skill_id: int) -> Optional[Diagnostic]:
    # Та же диагностика, что отдаёт GET /gamification/skills/{id}/diagnostic.
    return (db.query(Diagnostic)
            .filter(Diagnostic.skill_id == skill_id, Diagnostic.is_active.is_(True))
            .order_by(Diagnostic.id.desc()).first())


def prerequisites(db: Session) -> dict[int, list[int]]:
    """skill_id → что изучать до него."""
    found: dict[int, list[int]] = {}
    for row in db.query(SkillPrerequisite).order_by(SkillPrerequisite.skill_id, SkillPrerequisite.requires_skill_id):
        found.setdefault(row.skill_id, []).append(row.requires_skill_id)
    return found


def creates_cycle(graph: dict[int, list[int]], skill_id: int) -> bool:
    """Ведёт ли цепочка предпосылок темы обратно к ней самой."""
    seen, stack = set(), list(graph.get(skill_id, []))
    while stack:
        current = stack.pop()
        if current == skill_id:
            return True
        if current not in seen:
            seen.add(current)
            stack.extend(graph.get(current, []))
    return False


def problems(db: Session, skill: Skill, entry: Optional[CatalogSkill], graph: dict[int, list[int]],
             published: set[int]) -> list[str]:
    """Чего теме не хватает для публикации. published — id опубликованных тем."""
    found: list[str] = []
    subject = db.get(Subject, skill.subject_id)
    if not skill.is_active or subject is None or not subject.is_active:
        found.append("inactive")

    diagnostic = active_diagnostic(db, skill.id)
    diagnostic_ids = list(diagnostic.task_ids) if diagnostic else []
    if not diagnostic_ids:
        found.append("no_diagnostic")
    elif len(published_task_ids(db, Task.id.in_(diagnostic_ids))) != len(diagnostic_ids):
        found.append("diagnostic_unpublished")

    sets: dict[str, list[int]] = {}
    for name in ("practice", "recheck"):
        group_id = getattr(entry, f"{name}_group_id", None)
        sets[name] = published_task_ids(db, Task.task_group_id == group_id) if group_id else []
        if not sets[name]:
            found.append(f"no_{name}")
    if entry is not None and entry.practice_group_id and entry.practice_group_id == entry.recheck_group_id:
        found.append("same_group")
    used = sets["practice"] + sets["recheck"]
    if set(diagnostic_ids) & set(used):
        found.append("sets_overlap")
    if used and db.query(Task.id).filter(Task.id.in_(used), Task.skill_id != skill.id).first():
        found.append("foreign_tasks")

    need = entry.min_correct if entry else None
    if need is None or need < 1:
        found.append("no_criterion")
    elif sets["recheck"] and need > len(sets["recheck"]):
        found.append("criterion_too_high")

    every = diagnostic_ids + used
    if every and db.query(Task.id).filter(
            Task.id.in_(every),
            (Task.estimated_time_seconds.is_(None)) | (Task.estimated_time_seconds <= 0)).first():
        found.append("duration_missing")
    elif entry is None or not entry.durations_confirmed:
        found.append("durations_unconfirmed")

    if creates_cycle(graph, skill.id):
        found.append("prerequisite_cycle")
    elif any(required not in published for required in graph.get(skill.id, [])):
        found.append("prerequisite_unpublished")
    return found


def available(db: Session) -> list[tuple[Skill, Subject, CatalogSkill, list[int]]]:
    """
    Темы, которые можно предлагать: опубликованы, покрытие цело и все
    предпосылки тоже доступны. В порядке каталога, с id предпосылок.
    """
    rows = (db.query(Skill, Subject, CatalogSkill)
            .join(CatalogSkill, CatalogSkill.skill_id == Skill.id)
            .join(Subject, Subject.id == Skill.subject_id)
            .filter(CatalogSkill.published_at.isnot(None))
            .order_by(Subject.order, Subject.id, Skill.order, Skill.id).all())
    graph = prerequisites(db)
    published = {skill.id for skill, _, _ in rows}
    whole = {skill.id for skill, _, entry in rows if not problems(db, skill, entry, graph, published)}
    while True:  # сломанная предпосылка скрывает и всё, что на неё опирается
        broken = {i for i in whole if any(required not in whole for required in graph.get(i, []))}
        if not broken:
            break
        whole -= broken
    return [(skill, subject, entry, graph.get(skill.id, []))
            for skill, subject, entry in rows if skill.id in whole]


def publish(db: Session, skill: Skill, entry: CatalogSkill, admin_id: Optional[int] = None) -> list[str]:
    """Опубликовать, если всё на месте; иначе вернуть, чего не хватает (без commit)."""
    db.flush()
    graph = prerequisites(db)
    published = {row.skill_id for row in db.query(CatalogSkill).filter(CatalogSkill.published_at.isnot(None))}
    found = problems(db, skill, entry, graph, published)
    if not found:
        entry.published_at = entry.published_at or datetime.utcnow()
        entry.published_by_admin_id = entry.published_by_admin_id or admin_id
        db.flush()
    return found
