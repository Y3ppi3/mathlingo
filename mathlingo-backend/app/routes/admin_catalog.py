"""
Каталог тем в админке (ВКР-01, docs/CATALOG.md): чего не хватает теме,
предпосылки, критерий, публикация и снятие.

Флагом не закрыт: тему готовят до того, как включают планы ученикам.
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Admin, CatalogSkill, Skill, SkillPrerequisite, Subject, Task, TaskGroup
from app.routes._admin_rbac import CAN_MANAGE_CONTENT
from app.services import catalog

router = APIRouter(prefix="/admin/catalog", tags=["admin_catalog"])


def _item(db: Session, skill: Skill, subject: Subject, entry: Optional[CatalogSkill],
          graph: dict[int, list[int]], published: set[int]) -> dict:
    return {
        "skill_id": skill.id, "name": skill.name, "subject_id": subject.id, "subject_name": subject.name,
        "practice_group_id": entry.practice_group_id if entry else None,
        "recheck_group_id": entry.recheck_group_id if entry else None,
        "min_correct": entry.min_correct if entry else None,
        "durations_confirmed": bool(entry and entry.durations_confirmed),
        "requires": graph.get(skill.id, []),
        "published": skill.id in published,
        "problems": catalog.problems(db, skill, entry, graph, published),
    }


def _published(db: Session) -> set[int]:
    return {row.skill_id for row in db.query(CatalogSkill).filter(CatalogSkill.published_at.isnot(None))}


def _one(db: Session, skill: Skill) -> dict:
    return _item(db, skill, db.get(Subject, skill.subject_id), db.get(CatalogSkill, skill.id),
                 catalog.prerequisites(db), _published(db))


def _skill(db: Session, skill_id: int) -> Skill:
    skill = db.get(Skill, skill_id)
    if skill is None:
        raise HTTPException(status_code=404, detail="Тема не найдена")
    return skill


@router.get("")
def list_catalog(db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_CONTENT)):
    graph, published = catalog.prerequisites(db), _published(db)
    rows = (db.query(Skill, Subject, CatalogSkill)
            .join(Subject, Subject.id == Skill.subject_id)
            .outerjoin(CatalogSkill, CatalogSkill.skill_id == Skill.id)
            .order_by(Subject.order, Subject.id, Skill.order, Skill.id).all())
    available = {skill.id for skill, _, _, _ in catalog.available(db)}
    # Наборы для выбора: группы вне карты, в которых есть задания этой темы.
    groups: dict[int, list[dict]] = {}
    found = (db.query(Task.skill_id, TaskGroup.id, TaskGroup.name)
             .join(TaskGroup, TaskGroup.id == Task.task_group_id)
             .filter(TaskGroup.location_id.is_(None), Task.skill_id.isnot(None))
             .distinct().order_by(TaskGroup.id))
    for skill_id, group_id, name in found:
        groups.setdefault(skill_id, []).append({"id": group_id, "name": name})
    return [{**_item(db, skill, subject, entry, graph, published), "available": skill.id in available,
             "groups": groups.get(skill.id, [])}
            for skill, subject, entry in rows]


class EntryBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    practice_group_id: Optional[int] = None
    recheck_group_id: Optional[int] = None
    min_correct: Optional[int] = Field(default=None, ge=1, le=100)
    durations_confirmed: bool = False
    requires: List[int] = Field(default_factory=list, max_length=20)


@router.put("/{skill_id}")
def save_entry(skill_id: int, body: EntryBody, db: Session = Depends(get_db),
               _: Admin = Depends(CAN_MANAGE_CONTENT)):
    skill = _skill(db, skill_id)
    for group_id in (body.practice_group_id, body.recheck_group_id):
        if group_id is None:
            continue
        group = db.get(TaskGroup, group_id)
        if group is None or group.location_id is not None:
            raise HTTPException(status_code=422, detail={"code": "bad_group"})
    requires = sorted(set(body.requires))
    if skill.id in requires or any(db.get(Skill, i) is None for i in requires):
        raise HTTPException(status_code=422, detail={"code": "bad_prerequisite"})
    graph = catalog.prerequisites(db)
    graph[skill.id] = requires
    if catalog.creates_cycle(graph, skill.id):
        raise HTTPException(status_code=422, detail={"code": "prerequisite_cycle"})

    entry = db.get(CatalogSkill, skill.id)
    if entry is None:
        entry = CatalogSkill(skill_id=skill.id)
        db.add(entry)
    entry.practice_group_id = body.practice_group_id
    entry.recheck_group_id = body.recheck_group_id
    entry.min_correct = body.min_correct
    entry.durations_confirmed = body.durations_confirmed
    db.query(SkillPrerequisite).filter(SkillPrerequisite.skill_id == skill.id).delete()
    db.add_all(SkillPrerequisite(skill_id=skill.id, requires_skill_id=i) for i in requires)
    db.flush()
    if entry.published_at is not None:
        found = catalog.problems(db, skill, entry, catalog.prerequisites(db), _published(db))
        if found:  # опубликованную тему нельзя сохранить в неполном виде
            db.rollback()
            raise HTTPException(status_code=409, detail={"code": "published_incomplete", "problems": found})
    db.commit()
    return _one(db, skill)


@router.post("/{skill_id}/publish")
def publish_skill(skill_id: int, db: Session = Depends(get_db), admin: Admin = Depends(CAN_MANAGE_CONTENT)):
    skill = _skill(db, skill_id)
    entry = db.get(CatalogSkill, skill.id)
    if entry is None:
        found = catalog.problems(db, skill, None, catalog.prerequisites(db), _published(db))
    else:
        found = catalog.publish(db, skill, entry, admin.id)
    if found:
        raise HTTPException(status_code=409, detail={"code": "incomplete", "problems": found})
    db.commit()
    return _one(db, skill)


@router.post("/{skill_id}/unpublish")
def unpublish_skill(skill_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_CONTENT)):
    skill = _skill(db, skill_id)
    entry = db.get(CatalogSkill, skill.id)
    if entry is None or entry.published_at is None:
        return _one(db, skill)
    published = _published(db)
    dependants = [r.skill_id for r in db.query(SkillPrerequisite)
                  .filter(SkillPrerequisite.requires_skill_id == skill.id) if r.skill_id in published]
    if dependants:
        names = [db.get(Skill, i).name for i in sorted(dependants)]
        raise HTTPException(status_code=409, detail={"code": "has_dependants", "names": names})
    entry.published_at = None
    entry.published_by_admin_id = None
    db.commit()
    return _one(db, skill)
