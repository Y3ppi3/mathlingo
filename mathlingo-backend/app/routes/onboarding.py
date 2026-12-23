# app/routes/onboarding.py
"""
Онбординг ученика (ВКР-04, docs/ONBOARDING.md). Закрыт флагом onboarding, он
проверяется до первого обращения к learner_profiles.

  GET /api/onboarding   ответы, выбор навыков, непройденные диагностики и план
  PUT /api/onboarding   сохранить ответы (повтор заменяет прежние)
"""
from datetime import date, datetime, timedelta
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.models import LearnerProfile, User
from app.routes.teacher import role_of
from app.services import onboarding, pilot
from app.services.feature_flags import require_feature

router = APIRouter(prefix="/api/onboarding", tags=["onboarding"],
                   dependencies=[Depends(require_feature("onboarding"))])


class ProfileBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    motive: Literal["exam", "semester", "topic", "gaps", "interest"]
    subject_id: Optional[int] = None
    skill_ids: List[int] = Field(default_factory=list, max_length=50)
    result: Optional[Literal["practice", "check"]] = None
    level: Literal["beginner", "intermediate", "confident"]
    daily_minutes: int = Field(ge=5, le=180)
    deadline: Optional[date] = None


def _today(value: Optional[date]) -> date:
    """Дата ученика из запроса, если она расходится с серверной не больше чем на сутки."""
    server = datetime.utcnow().date()
    return value if value and abs((value - server).days) <= 1 else server


def _profile_view(row: LearnerProfile) -> dict:
    return {"motive": row.motive, "subject_id": row.subject_id, "skill_ids": row.skill_ids, "result": row.result,
            "level": row.level, "daily_minutes": row.daily_minutes,
            "deadline": row.deadline}


def _catalog(states: list[dict]) -> list[dict]:
    subjects: dict[int, dict] = {}
    for s in states:
        subject = subjects.setdefault(s["subject_id"], {"subject_id": s["subject_id"], "name": s["subject_name"],
                                                        "skills": []})
        subject["skills"].append({"skill_id": s["skill_id"], "name": s["name"]})
    return list(subjects.values())


# Смещение часов ученика от UTC в минутах: от UTC−12 до UTC+14.
OFFSET = Query(default=0, description="минуты восточнее UTC")


def _view(db: Session, user: User, today: date, utc_offset: int) -> dict:
    utc_offset = max(-720, min(840, utc_offset))
    if role_of(db, user.id) != "student":
        return {"eligible": False, "catalog": [], "profile": None, "pending": [], "plan": None, "assignment": None}
    counted: set[int] = set()
    states = onboarding.skill_states(db, user, counted)
    row = db.get(LearnerProfile, user.id)
    profile, pending, plan = None, [], None
    if row is not None:
        profile = _profile_view(row)
        chosen = onboarding.chosen_skills(profile, states)
        pending = [{"skill_id": s["skill_id"], "subject_id": s["subject_id"], "name": s["name"]}
                   for s in chosen if not s["diagnostic"]["done"]]
        if chosen and not pending:
            deadline = profile["deadline"] if profile["motive"] != "interest" else None
            spent = onboarding.spent_today(db, chosen, counted, today, utc_offset)
            plan = onboarding.build_plan({**profile, "deadline": deadline}, chosen, today, spent)
    # Назначение преподавателя показывается выше плана.
    return {"eligible": True, "catalog": _catalog(states), "profile": profile, "pending": pending,
            "plan": plan, "assignment": pilot.teacher_assignment(db, user)}


def _check_goal(body: ProfileBody, catalog: list[dict], today: date) -> None:
    def bad(code: str):
        raise HTTPException(status_code=422, detail={"code": code})

    if body.deadline is not None and not today <= body.deadline <= today + timedelta(days=730):
        bad("bad_deadline")
    if body.motive == "exam" and body.deadline is None:
        bad("deadline_required")
    if body.motive == "topic" and body.result is None:
        bad("result_required")
    if not catalog:  # готовых наборов нет: сохраняем цель без выбора тем
        return
    subjects = {s["subject_id"] for s in catalog}
    skills = {k["skill_id"] for s in catalog for k in s["skills"]}
    if body.motive in ("exam", "topic"):
        if not body.skill_ids or not set(body.skill_ids) <= skills or (body.motive == "topic" and len(body.skill_ids) != 1):
            bad("bad_skills")
    elif body.motive in ("semester", "interest"):
        if body.subject_id not in subjects:
            bad("bad_subject")
    elif body.subject_id is not None and body.subject_id not in subjects:
        bad("bad_subject")


@router.get("")
def get_onboarding(today: Optional[date] = Query(default=None), utc_offset: int = OFFSET,
                   db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _view(db, user, _today(today), utc_offset)


@router.put("")
def save_onboarding(body: ProfileBody, today: Optional[date] = Query(default=None), utc_offset: int = OFFSET,
                    db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if role_of(db, user.id) != "student":
        raise HTTPException(status_code=403, detail={"code": "wrong_role", "message": "План строится для ученика"})
    day = _today(today)
    _check_goal(body, _catalog(onboarding.skill_states(db, user)), day)
    row = db.get(LearnerProfile, user.id)
    if row is None:
        row = LearnerProfile(user_id=user.id)
        db.add(row)
    row.motive = body.motive
    row.subject_id = body.subject_id if body.motive in ("semester", "gaps", "interest") else None
    row.skill_ids = body.skill_ids if body.motive in ("exam", "topic") else []
    row.result = body.result if body.motive == "topic" else None
    row.level = body.level
    row.daily_minutes = body.daily_minutes
    row.deadline = body.deadline if body.motive != "interest" else None
    try:
        db.commit()
    except IntegrityError:  # параллельное первое сохранение
        db.rollback()
        raise HTTPException(status_code=409, detail={"code": "retry"})
    return _view(db, user, day, utc_offset)
