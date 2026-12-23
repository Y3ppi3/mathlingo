# app/routes/learning.py
"""
Учебная архитектура (docs/LEARNING_ARCHITECTURE.md, docs/ADMIN_PANEL.md):

  ученик  GET  /api/learning/route         маршрут с запасными вариантами
          GET  /api/learning/assignments   мои назначения и их выполнение
          GET  /api/learning/pilot         пилот по производным (флаг adaptive_learning)
          POST /api/learning/lesson-time   активное время открытого занятия (ВКР-10)

  админка /admin/learning/…                игры, карты, группы, назначения,
                                           профили учеников, сводка

Права: просмотр — любая роль staff; карты и доступность игр —
superadmin/content_manager; группы и назначения — superadmin/teacher.
Мутирующие запросы защищены общим CSRF-middleware (main.py) — отдельной
обработки здесь нет и не должно быть.
"""
import logging
from datetime import datetime, timezone
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.ai.gateway import Gateway, get_gateway
from app.auth import get_current_user, require_role
from app.database import get_db
from app.models import (
    Admin, Assignment, AssignmentAuthor, AssignmentProgress, Attempt, CatalogSkill, GameScenario, GameSetting, LearningMap,
    LearningMapVersion, MasteryState, Skill, StudentGroup, StudentGroupMember, User, UserGameProgress,
)
from app.routes.game_scenarios import _invalidate_active_scenario_cache
from app.routes.gamification_tasks import _is_answer_correct
from app.services import (
    builtin_scenarios, catalog, feature_flags, game_catalog, game_registry, learning, lesson_ai, lesson_time, pilot,
    rate_limit, study_metrics, subscription, topic_assignments,
)
from app.services.feature_flags import require_any_feature

logger = logging.getLogger(__name__)

student_router = APIRouter(prefix="/api/learning", tags=["learning"])
router = APIRouter(prefix="/admin/learning", tags=["admin_learning"])

CAN_VIEW = require_role("superadmin", "content_manager", "teacher")
CAN_MANAGE_CONTENT = require_role("superadmin", "content_manager")
CAN_MANAGE_PEOPLE = require_role("superadmin", "teacher")


# ===========================================================================
# Ученик
# ===========================================================================

@student_router.get("/route")
def my_route(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return learning.resolve_route(db, user)


@student_router.get("/assignments")
def my_assignments(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    assignments = learning.assignments_for(db, user)
    topics = topic_assignments.Topics(db, assignments, [user.id])
    views = [learning.assignment_view(db, a, user.id, topics) for a in assignments]
    if views and feature_flags.is_enabled(db, "teacher_accounts", user=user):
        names = dict(db.query(AssignmentAuthor.assignment_id, User.username)
                     .join(User, User.id == AssignmentAuthor.user_id)
                     .filter(AssignmentAuthor.assignment_id.in_([v["id"] for v in views])))
        for view in views:
            view["teacher"] = names.get(view["id"])  # None — назначил сотрудник
    return views


# Занятия темы открыты пилоту, плану онбординга и заданиям преподавателя.
LESSONS = [Depends(require_any_feature("adaptive_learning", "onboarding", "teacher_accounts"))]


@student_router.get("/pilot", dependencies=LESSONS)
def my_pilot(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return {**pilot.overview(db, user), "assistant": subscription.lesson_ai_actions(db, user)}


class LessonAIBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["hint", "mistake"]
    task_id: int = Field(ge=1)
    # Только для разбора ошибки: то, что ученик только что отправил.
    answer: Optional[str] = Field(default=None, max_length=100)
    locale: str = Field(default="ru", max_length=10)  # незнакомый язык — русский
    # Занятие, в котором спросили, — для измерения времени (ВКР-10).
    visit_id: Optional[str] = Field(default=None, min_length=8, max_length=64, pattern=r"^[A-Za-z0-9-]+$")
    active_ms: int = Field(default=0, ge=0, le=lesson_time.MAX_VISIT_MS)


@student_router.post("/lesson-ai", dependencies=LESSONS)
def ask_lesson_ai(body: LessonAIBody, request: Request, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user), gateway: Gateway = Depends(get_gateway)):
    if body.action not in subscription.lesson_ai_actions(db, user):
        raise HTTPException(status_code=409, detail={"code": "assistant_off", "message": "Чубзик сейчас не помогает"})
    rate_limit.check(request, [(rate_limit.LESSON_AI_PER_ACCOUNT, str(user.id))])
    task = lesson_ai.practice_task(db, body.task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Помощь доступна только в заданиях практики")
    if body.action == "mistake":
        # Разбор называет ответ: без объяснения задания ученик его ещё не видел,
        # и следующая попытка считалась бы самостоятельной.
        if not lesson_ai.explanation(task):
            raise HTTPException(status_code=409, detail="У этого задания нет разбора")
        last = (db.query(Attempt.is_correct)
                .filter(Attempt.user_id == user.id, Attempt.content_type == "task", Attempt.content_id == task.id)
                .order_by(Attempt.id.desc()).first())
        if last is None or last[0] or not body.answer or _is_answer_correct(task, body.answer):
            raise HTTPException(status_code=409, detail="Разбор ошибки — после неверного ответа")
    skill_id, user_id = task.skill_id, user.id
    reply = lesson_ai.ask(db, gateway, task, user_id, body.action, answer=body.answer, locale=body.locale)
    if reply.status == "ok" and body.visit_id and skill_id:
        try:
            lesson_time.mark_ai_used(db, user, body.visit_id, skill_id, "practice", body.active_ms)
        except Exception:  # учёт не должен отнимать у ученика полученный ответ
            logger.exception("lesson_ai_mark_failed")
            db.rollback()
    return {"status": reply.status, "text": reply.text, "is_test": reply.is_test}


class LessonTimeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    visit_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,36}$")
    skill_id: int
    step: Literal["diagnostic", "practice", "recheck"]
    active_ms: int = Field(ge=0, le=86_400_000)


@student_router.post("/lesson-time", dependencies=LESSONS)
def lesson_time_report(body: LessonTimeBody, request: Request, db: Session = Depends(get_db),
                       user: User = Depends(get_current_user)):
    rate_limit.check(request, [(rate_limit.LESSON_TIME_PER_ACCOUNT, str(user.id))])
    published = db.query(CatalogSkill.skill_id).filter(
        CatalogSkill.skill_id == body.skill_id, CatalogSkill.published_at.isnot(None)).first()
    if published is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Тема не входит в каталог")
    counted = lesson_time.record(db, user, body.visit_id, body.skill_id, body.step, body.active_ms)
    if counted is None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Этот идентификатор занят другим занятием")
    return {"active_ms": counted}


@router.get("/study-metrics")
def study_report(db: Session = Depends(get_db), admin: Admin = Depends(CAN_MANAGE_CONTENT)):
    return study_metrics.report(db)


# ===========================================================================
# Админка: игры
# ===========================================================================

class GameStatusBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["published", "archived"]
    note: Optional[str] = Field(default=None, max_length=500)


def _scenario_source(db: Session, game_id: str) -> Optional[dict]:
    """Откуда сценарная игра берёт задания прямо сейчас (без записи в БД)."""
    if game_id not in game_registry.SCENARIO_GAMES:
        return None
    template_key, mode = game_registry.SCENARIO_GAMES[game_id]
    now = datetime.utcnow()
    rows = db.query(GameScenario).filter(GameScenario.template_key == template_key).all()
    rows = [r for r in rows if (r.config or {}).get("mode") == mode] if mode else rows
    published = [r for r in rows if r.status == "published"
                 and (r.availability_from is None or r.availability_from <= now)
                 and (r.availability_to is None or r.availability_to >= now)]
    published.sort(key=lambda r: r.published_at or r.created_at, reverse=True)
    builtin_key = builtin_scenarios.key_for(template_key, mode)
    builtin = next((r for r in rows if r.builtin_key == builtin_key), None)
    if published:
        p = published[0]
        kind = "builtin" if p.builtin_key else "custom"
        return {"kind": kind, "scenario_id": p.id, "tasks": _task_count(p.config)}
    if builtin is not None and builtin.status == "archived":
        return {"kind": "withdrawn", "scenario_id": builtin.id, "tasks": 0}
    return {"kind": "builtin", "scenario_id": builtin.id if builtin else None,
            "tasks": _task_count(builtin_scenarios.BUILTIN_CONFIGS.get(builtin_key) or {})}


def _task_count(config: dict) -> int:
    return len(config.get("problems") or config.get("tasks") or [])


@router.get("/games")
def list_games(db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    settings = {s.game_id: s for s in db.query(GameSetting).all()}
    usage = learning.usage_by_game(db)
    out = []
    for g in game_catalog.get_catalog():
        s = settings.get(g["id"])
        u = usage.get(g["id"], {"maps": [], "assignments": 0})
        out.append({
            **g,
            "status": s.status if s else "published",
            "note": s.note if s else None,
            "updated_at": s.updated_at if s else None,
            "engine": "scenario" if g["launch"]["kind"] == "subject" else "levels",
            "scenario": _scenario_source(db, g["id"]),
            "maps": u["maps"],
            "active_assignments": u["assignments"],
        })
    return out


@router.put("/games/{game_id}/status")
def set_game_status(game_id: str, body: GameStatusBody, db: Session = Depends(get_db),
                    admin: Admin = Depends(CAN_MANAGE_CONTENT)):
    if game_catalog.entry_of(game_id) is None:
        raise HTTPException(status_code=404, detail="Игры нет в каталоге")
    row = db.query(GameSetting).filter(GameSetting.game_id == game_id).first()
    if row is None:
        row = GameSetting(game_id=game_id)
        db.add(row)
    row.status = body.status
    row.note = body.note
    row.updated_by_admin_id = admin.id
    row.updated_at = datetime.utcnow()
    db.commit()
    if game_id in game_registry.SCENARIO_GAMES:
        _invalidate_active_scenario_cache(game_registry.SCENARIO_GAMES[game_id][0])
    return {"game_id": game_id, "status": row.status, "note": row.note}


# ===========================================================================
# Админка: учебные карты
# ===========================================================================

class StageContent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: str = Field(max_length=16)
    id: str = Field(max_length=64)


class Stage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_\-]+$")
    title: str = Field(max_length=160)
    content: StageContent
    requires: List[str] = Field(default_factory=list, max_length=50)


LevelField = Optional[Literal["school", "student", "advanced"]]


class MapCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=160)
    description: Optional[str] = Field(default=None, max_length=1000)
    level: LevelField = None
    stages: List[Stage] = Field(default_factory=list, max_length=200)


class MapUpdate(MapCreate):
    pass


class MapValidate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    level: LevelField = None
    stages: List[Stage] = Field(default_factory=list, max_length=200)


class MapDefault(BaseModel):
    model_config = ConfigDict(extra="forbid")
    is_default: bool


def _stages_json(stages: List[Stage]) -> list:
    return [s.model_dump() for s in stages]


def _map_or_404(db: Session, map_id: int) -> LearningMap:
    lmap = db.query(LearningMap).filter(LearningMap.id == map_id).first()
    if lmap is None:
        raise HTTPException(status_code=404, detail="Карта не найдена")
    return lmap


def _map_assignments(db: Session, map_id: int) -> list[Assignment]:
    return db.query(Assignment).filter(
        Assignment.content_type == "map", Assignment.content_id == str(map_id), Assignment.status == "active").all()


def _map_view(db: Session, lmap: LearningMap, detail: bool = False) -> dict:
    version = learning.latest_version(db, lmap.id)
    report = learning.validate_stages(db, lmap.draft_stages, lmap.level)
    live_report = learning.validate_stages(db, version.stages, lmap.level) if version else None
    assignments = _map_assignments(db, lmap.id)
    view = {
        "id": lmap.id, "title": lmap.title, "description": lmap.description, "level": lmap.level,
        "status": lmap.status, "is_default": lmap.is_default,
        "stage_count": len(lmap.draft_stages or []),
        "published_version": lmap.published_version, "published_at": lmap.published_at,
        "updated_at": lmap.updated_at, "created_at": lmap.created_at,
        "has_unpublished_changes": version is None or version.stages != lmap.draft_stages or version.title != lmap.title,
        "draft_errors": len(report["errors"]),
        # Проблемы уже опубликованной версии (например, игру сняли после публикации).
        "live_problems": [e for e in (live_report["errors"] if live_report else [])],
        "active_assignments": len(assignments),
    }
    if detail:
        progress_ids = [a.id for a in assignments]
        started = db.query(func.count(AssignmentProgress.id)).filter(
            AssignmentProgress.assignment_id.in_(progress_ids)).scalar() if progress_ids else 0
        view.update({
            "stages": lmap.draft_stages, "validation": report,
            "versions": [{"version": v.version, "title": v.title, "published_at": v.published_at, "stage_count": len(v.stages)}
                         for v in db.query(LearningMapVersion).filter(LearningMapVersion.map_id == lmap.id)
                         .order_by(LearningMapVersion.version.desc()).all()],
            "assignments": [{"id": a.id, "title": a.title, "target_type": a.target_type, "target_id": a.target_id,
                             "map_version": a.map_version} for a in assignments],
            "students_started": started,
        })
    return view


@router.get("/maps")
def list_maps(db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    maps = db.query(LearningMap).order_by(LearningMap.status == "archived", LearningMap.updated_at.desc()).all()
    return [_map_view(db, m) for m in maps]


@router.post("/maps/validate")
def validate_map(body: MapValidate, db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    return learning.validate_stages(db, _stages_json(body.stages), body.level)


@router.post("/maps", status_code=201)
def create_map(body: MapCreate, db: Session = Depends(get_db), admin: Admin = Depends(CAN_MANAGE_CONTENT)):
    lmap = LearningMap(title=body.title.strip(), description=body.description, level=body.level,
                       status="draft", draft_stages=_stages_json(body.stages), created_by_admin_id=admin.id)
    db.add(lmap)
    db.commit()
    db.refresh(lmap)
    return _map_view(db, lmap, detail=True)


@router.get("/maps/{map_id}")
def get_map(map_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    return _map_view(db, _map_or_404(db, map_id), detail=True)


@router.put("/maps/{map_id}")
def update_map(map_id: int, body: MapUpdate, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_CONTENT)):
    lmap = _map_or_404(db, map_id)
    if lmap.status == "archived":
        raise HTTPException(status_code=409, detail="Карта в архиве — сначала верните её из архива")
    # Правится только черновик: ученики продолжают идти по опубликованной версии.
    lmap.title = body.title.strip()
    lmap.description = body.description
    lmap.level = body.level
    lmap.draft_stages = _stages_json(body.stages)
    lmap.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(lmap)
    return _map_view(db, lmap, detail=True)


@router.post("/maps/{map_id}/publish")
def publish_map(map_id: int, db: Session = Depends(get_db), admin: Admin = Depends(CAN_MANAGE_CONTENT)):
    lmap = _map_or_404(db, map_id)
    if lmap.status == "archived":
        raise HTTPException(status_code=409, detail="Карта в архиве — сначала верните её из архива")
    try:
        learning.publish(db, lmap, admin.id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail={"code": "invalid_map", "message": "Карта содержит ошибки",
                                                     "validation": e.args[0]})
    db.refresh(lmap)
    return _map_view(db, lmap, detail=True)


@router.post("/maps/{map_id}/archive")
def archive_map(map_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_CONTENT)):
    lmap = _map_or_404(db, map_id)
    if lmap.status == "archived":
        raise HTTPException(status_code=409, detail="Карта уже в архиве")
    lmap.status = "archived"
    lmap.is_default = False
    lmap.archived_at = datetime.utcnow()
    lmap.updated_at = lmap.archived_at
    db.commit()
    return _map_view(db, lmap, detail=True)


@router.post("/maps/{map_id}/restore")
def restore_map(map_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_CONTENT)):
    lmap = _map_or_404(db, map_id)
    if lmap.status != "archived":
        raise HTTPException(status_code=409, detail="Карта не в архиве")
    lmap.status = "published" if lmap.published_version else "draft"
    lmap.archived_at = None
    lmap.updated_at = datetime.utcnow()
    db.commit()
    return _map_view(db, lmap, detail=True)


@router.put("/maps/{map_id}/default")
def set_default_map(map_id: int, body: MapDefault, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_CONTENT)):
    lmap = _map_or_404(db, map_id)
    if body.is_default:
        if lmap.status != "published":
            raise HTTPException(status_code=409, detail="Картой по умолчанию может быть только опубликованная карта")
        # Не больше одной карты по умолчанию на уровень.
        db.query(LearningMap).filter(LearningMap.id != lmap.id, LearningMap.level == lmap.level
                                     if lmap.level is not None else LearningMap.level.is_(None)).update(
            {"is_default": False}, synchronize_session=False)
    lmap.is_default = body.is_default
    db.commit()
    return _map_view(db, lmap)


@router.get("/maps/{map_id}/preview")
def preview_map(map_id: int, draft: bool = Query(default=True), db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    """Маршрут глазами ученика без прогресса: что откроется сразу, что после чего."""
    lmap = _map_or_404(db, map_id)
    if draft:
        stages = lmap.draft_stages or []
    else:
        version = learning.latest_version(db, lmap.id)
        stages = version.stages if version else []
    return {"stages": learning._stage_statuses(stages, set(), game_registry.archived_ids(db)),
            "validation": learning.validate_stages(db, stages, lmap.level)}


# ===========================================================================
# Админка: группы
# ===========================================================================

class GroupBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)


class MembersBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    add: List[int] = Field(default_factory=list, max_length=500)
    remove: List[int] = Field(default_factory=list, max_length=500)
    # Ученик уже в другой группе: без move=true — 409 со списком, с ним — перевод.
    move: bool = False


def _group_or_404(db: Session, group_id: int) -> StudentGroup:
    group = db.query(StudentGroup).filter(StudentGroup.id == group_id).first()
    if group is None:
        raise HTTPException(status_code=404, detail="Группа не найдена")
    return group


def _group_view(db: Session, group: StudentGroup) -> dict:
    members = db.query(StudentGroupMember).filter(StudentGroupMember.group_id == group.id).count()
    assignments = db.query(Assignment).filter(Assignment.target_type == "group", Assignment.target_id == group.id,
                                              Assignment.status == "active").all()
    map_assignment = next((a for a in assignments if a.content_type == "map"), None)
    warnings = []
    if members == 0:
        warnings.append({"code": "no_members", "message": "В группе нет учеников"})
    if map_assignment is None:
        warnings.append({"code": "no_map", "message": "Карта не назначена — ученики идут по карте по умолчанию или автоматическому маршруту"})
    for a in assignments:
        _, problem = learning.required_stages(db, a)
        if problem:
            warnings.append({"code": "assignment_" + problem["code"], "message": f"«{a.title}»: {problem['message']}"})
    return {
        "id": group.id, "name": group.name, "description": group.description,
        "archived": group.archived_at is not None, "created_at": group.created_at,
        "member_count": members, "active_assignments": len(assignments),
        "map": {"assignment_id": map_assignment.id, "title": map_assignment.title} if map_assignment else None,
        "warnings": warnings,
    }


@router.get("/groups")
def list_groups(db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    groups = db.query(StudentGroup).order_by(StudentGroup.archived_at.isnot(None), StudentGroup.name).all()
    return [_group_view(db, g) for g in groups]


@router.post("/groups", status_code=201)
def create_group(body: GroupBody, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_PEOPLE)):
    group = StudentGroup(name=body.name.strip(), description=body.description)
    db.add(group)
    db.commit()
    db.refresh(group)
    return _group_view(db, group)


@router.put("/groups/{group_id}")
def update_group(group_id: int, body: GroupBody, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_PEOPLE)):
    group = _group_or_404(db, group_id)
    group.name = body.name.strip()
    group.description = body.description
    db.commit()
    return _group_view(db, group)


@router.post("/groups/{group_id}/archive")
def archive_group(group_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_PEOPLE)):
    group = _group_or_404(db, group_id)
    group.archived_at = group.archived_at or datetime.utcnow()
    db.commit()
    return _group_view(db, group)


@router.post("/groups/{group_id}/restore")
def restore_group(group_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_PEOPLE)):
    group = _group_or_404(db, group_id)
    group.archived_at = None
    db.commit()
    return _group_view(db, group)


@router.get("/groups/{group_id}")
def get_group(group_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    group = _group_or_404(db, group_id)
    rows = (db.query(User).join(StudentGroupMember, StudentGroupMember.user_id == User.id)
            .filter(StudentGroupMember.group_id == group.id).order_by(User.username).all())
    assignments = db.query(Assignment).filter(Assignment.target_type == "group", Assignment.target_id == group.id,
                                              Assignment.status == "active").order_by(Assignment.created_at.desc()).all()
    members = []
    for u in rows:
        views = [learning.assignment_view(db, a, u.id) for a in assignments]
        members.append({
            **_student_brief(u),
            "assignments_done": len([v for v in views if v["status"] == "completed"]),
            "assignments_total": len(views),
        })
    return {
        **_group_view(db, group), "members": members,
        "assignments": [_assignment_summary(db, a) for a in assignments],
    }


@router.put("/groups/{group_id}/members")
def update_members(group_id: int, body: MembersBody, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_PEOPLE)):
    group = _group_or_404(db, group_id)
    if group.archived_at is not None and body.add:
        raise HTTPException(status_code=409, detail="Группа в архиве — добавлять учеников нельзя")
    users = {u.id: u for u in db.query(User).filter(User.id.in_(body.add)).all()} if body.add else {}
    missing = [uid for uid in body.add if uid not in users]
    if missing:
        raise HTTPException(status_code=404, detail={"code": "students_missing", "ids": missing})
    conflicts = []
    for uid in body.add:
        m = db.query(StudentGroupMember).filter(StudentGroupMember.user_id == uid).first()
        if m is not None and m.group_id != group.id:
            u = db.query(User).filter(User.id == uid).first()
            other = db.query(StudentGroup).filter(StudentGroup.id == m.group_id).first()
            conflicts.append({"user_id": uid, "username": u.username if u else str(uid),
                              "group_id": m.group_id, "group": other.name if other else ""})
    if conflicts and not body.move:
        raise HTTPException(status_code=409, detail={"code": "in_other_group", "conflicts": conflicts,
                                                     "message": "Часть учеников уже состоит в других группах"})
    for uid in body.remove:
        db.query(StudentGroupMember).filter(StudentGroupMember.user_id == uid,
                                            StudentGroupMember.group_id == group.id).delete()
    for uid in body.add:
        m = db.query(StudentGroupMember).filter(StudentGroupMember.user_id == uid).first()
        if m is None:
            db.add(StudentGroupMember(group_id=group.id, user_id=uid))
        elif m.group_id != group.id:
            # Перевод: выполненное по назначениям прежней группы остаётся в
            # assignment_progress, новые требования — назначения новой группы.
            m.group_id = group.id
            m.joined_at = datetime.utcnow()
    db.commit()
    return get_group(group.id, db)


# ===========================================================================
# Админка: назначения
# ===========================================================================

class AssignmentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_type: Literal["user", "group"]
    target_id: int
    content_type: Literal["game", "map", "topic"]
    content_id: str = Field(min_length=1, max_length=64)
    title: Optional[str] = Field(default=None, max_length=200)
    note: Optional[str] = Field(default=None, max_length=1000)
    due_at: Optional[datetime] = None


def _naive_utc(value: Optional[datetime]) -> Optional[datetime]:
    """Срок с часовым поясом (браузер шлёт ISO с «Z») → наивный UTC, как остальные даты в БД."""
    if value is None or value.tzinfo is None:
        return value
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _target_label(db: Session, a: Assignment) -> str:
    if a.target_type == "group":
        g = db.query(StudentGroup).filter(StudentGroup.id == a.target_id).first()
        return f"Группа «{g.name}»" if g else "Группа удалена"
    u = db.query(User).filter(User.id == a.target_id).first()
    return u.username if u else "Ученик удалён"


def _recipients(db: Session, a: Assignment) -> list[int]:
    if a.target_type == "user":
        return [a.target_id]
    return [m.user_id for m in db.query(StudentGroupMember).filter(StudentGroupMember.group_id == a.target_id).all()]


def _assignment_summary(db: Session, a: Assignment, topics=None) -> dict:
    recipients = _recipients(db, a)
    if a.content_type == "topic":
        topics = topics or topic_assignments.Topics(db, [a], recipients)
        completed = sum(topics.progress(a, user_id)["state"] == "completed" for user_id in recipients)
    else:
        completed = db.query(func.count(AssignmentProgress.id)).filter(
            AssignmentProgress.assignment_id == a.id, AssignmentProgress.completed_at.isnot(None),
            AssignmentProgress.user_id.in_(recipients)).scalar() if recipients else 0
    _, problem = learning.required_stages(db, a, topics)
    return {
        "id": a.id, "title": a.title, "note": a.note, "due_at": a.due_at, "status": a.status,
        "target_type": a.target_type, "target_id": a.target_id, "target_label": _target_label(db, a),
        "content_type": a.content_type, "content_id": a.content_id, "map_version": a.map_version,
        "created_at": a.created_at, "withdrawn_at": a.withdrawn_at,
        "problem": problem, "recipients": len(recipients), "completed": completed,
    }


@router.get("/assignments")
def list_assignments(
        status_: Optional[Literal["active", "withdrawn"]] = Query(default=None, alias="status"),
        target_type: Optional[Literal["user", "group"]] = None,
        target_id: Optional[int] = None,
        db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    q = db.query(Assignment)
    if status_:
        q = q.filter(Assignment.status == status_)
    if target_type:
        q = q.filter(Assignment.target_type == target_type)
    if target_id is not None:
        q = q.filter(Assignment.target_id == target_id)
    rows = q.order_by(Assignment.created_at.desc()).limit(500).all()
    topics = topic_assignments.Topics(db, rows, [u for a in rows if a.content_type == "topic" for u in _recipients(db, a)])
    return [_assignment_summary(db, a, topics) for a in rows]


@router.post("/assignments", status_code=201)
def create_assignment(body: AssignmentCreate, db: Session = Depends(get_db), admin: Admin = Depends(CAN_MANAGE_PEOPLE)):
    a = new_assignment(db, body, admin.id)
    db.commit()
    db.refresh(a)
    _notify_assignment(db, a)
    return _assignment_summary(db, a)


def topic_title(db: Session, content_id: str) -> str:
    """Название темы, которую сейчас можно назначить."""
    offered = {str(skill.id): skill.name for skill, _, _, _ in catalog.available(db)}
    if content_id not in offered:
        raise HTTPException(status_code=404, detail="Темы нет в каталоге")
    return offered[content_id]


def new_assignment(db: Session, body: AssignmentCreate, admin_id: Optional[int]) -> Assignment:
    """Проверки и строка назначения без commit: права на цель проверяет вызывающий маршрут."""
    if body.target_type == "user":
        target = db.query(User).filter(User.id == body.target_id).first()
        if target is None:
            raise HTTPException(status_code=404, detail="Ученик не найден")
        if not target.is_active:
            raise HTTPException(status_code=409, detail="Аккаунт ученика деактивирован")
    else:
        target = db.query(StudentGroup).filter(StudentGroup.id == body.target_id).first()
        if target is None:
            raise HTTPException(status_code=404, detail="Группа не найдена")
        if target.archived_at is not None:
            raise HTTPException(status_code=409, detail="Группа в архиве")

    map_version = None
    if body.content_type == "topic":
        title = body.title or topic_title(db, body.content_id)
    elif body.content_type == "game":
        entry = game_catalog.entry_of(body.content_id)
        if entry is None:
            raise HTTPException(status_code=404, detail="Игры нет в каталоге")
        if not game_registry.is_available(db, body.content_id):
            raise HTTPException(status_code=409, detail="Игра снята с публикации — назначить её нельзя")
        title = body.title or entry["title"]
    else:
        lmap = db.query(LearningMap).filter(LearningMap.id == learning._int(body.content_id)).first()
        if lmap is None:
            raise HTTPException(status_code=404, detail="Карта не найдена")
        version = learning.latest_version(db, lmap.id)
        if lmap.status != "published" or version is None:
            raise HTTPException(status_code=409, detail="Назначить можно только опубликованную карту")
        live = learning.validate_stages(db, version.stages, lmap.level)
        if live["errors"]:
            raise HTTPException(status_code=409, detail={"code": "invalid_map", "message": "В опубликованной версии карты есть ошибки — исправьте и опубликуйте заново", "validation": live})
        map_version = version.version
        title = body.title or lmap.title

    duplicate = db.query(Assignment).filter(
        Assignment.status == "active", Assignment.target_type == body.target_type, Assignment.target_id == body.target_id,
        Assignment.content_type == body.content_type, Assignment.content_id == body.content_id).first()
    if duplicate is not None:
        raise HTTPException(status_code=409, detail={"code": "duplicate", "assignment_id": duplicate.id,
                                                     "message": "Такое назначение уже действует"})
    a = Assignment(target_type=body.target_type, target_id=body.target_id, content_type=body.content_type,
                   content_id=body.content_id, map_version=map_version, title=title.strip(), note=body.note,
                   due_at=_naive_utc(body.due_at), status="active", created_by_admin_id=admin_id)
    db.add(a)
    return a


def _notify_assignment(db: Session, a: Assignment) -> None:
    """Уведомление ученикам о новом назначении (ошибка уведомления не отменяет назначение)."""
    from app.models import StudentGroupMember
    from app.services import notifications
    if a.target_type == "user":
        users = [a.target_id]
    else:
        users = [m.user_id for m in db.query(StudentGroupMember).filter_by(group_id=a.target_id).all()]
    notifications.notify_many(db, users, "assignment_new",
                              {"title": a.title, "due_at": a.due_at.isoformat() if a.due_at else None},
                              link="/learning", dedupe_prefix=f"assignment:{a.id}")


@router.get("/assignments/{assignment_id}")
def get_assignment(assignment_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    a = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    if a is None:
        raise HTTPException(status_code=404, detail="Назначение не найдено")
    students = db.query(User).filter(User.id.in_(_recipients(db, a))).order_by(User.username).all()
    topics = topic_assignments.Topics(db, [a], _recipients(db, a))
    return {
        **_assignment_summary(db, a, topics),
        "students": [{**_student_brief(u), "progress": learning.assignment_view(db, a, u.id, topics)} for u in students],
    }


@router.post("/assignments/{assignment_id}/withdraw")
def withdraw_assignment(assignment_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_PEOPLE)):
    a = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    if a is None:
        raise HTTPException(status_code=404, detail="Назначение не найдено")
    if a.status == "withdrawn":
        raise HTTPException(status_code=409, detail="Назначение уже отозвано")
    # Отзыв не удаляет выполненное: assignment_progress остаётся как история.
    a.status = "withdrawn"
    a.withdrawn_at = datetime.utcnow()
    db.commit()
    return _assignment_summary(db, a)


# ===========================================================================
# Админка: ученики
# ===========================================================================

def _student_brief(u: User) -> dict:
    # Только учебно-значимое: ни хеша пароля, ни токенов.
    return {"id": u.id, "username": u.username, "email": u.email, "is_active": u.is_active,
            "level": u.level, "created_at": u.created_at}


@router.get("/students")
def list_students(
        q: Optional[str] = Query(default=None, max_length=100),
        group_id: Optional[int] = None,
        no_group: bool = False,
        status_: Optional[Literal["active", "inactive"]] = Query(default=None, alias="status"),
        level: Optional[str] = Query(default=None, max_length=16),
        page: int = Query(default=1, ge=1),
        page_size: int = Query(default=25, ge=1, le=100),
        db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    query = db.query(User, StudentGroupMember.group_id).outerjoin(StudentGroupMember, StudentGroupMember.user_id == User.id)
    if q:
        like = f"%{q.lower()}%"
        query = query.filter(func.lower(User.username).like(like) | func.lower(User.email).like(like))
    if group_id is not None:
        query = query.filter(StudentGroupMember.group_id == group_id)
    if no_group:
        query = query.filter(StudentGroupMember.group_id.is_(None))
    if status_:
        query = query.filter(User.is_active.is_(status_ == "active"))
    if level == "none":
        query = query.filter(User.level.is_(None))
    elif level:
        query = query.filter(User.level == level)
    total = query.count()
    rows = query.order_by(User.username).offset((page - 1) * page_size).limit(page_size).all()
    groups = {g.id: g.name for g in db.query(StudentGroup).all()}
    ids = [u.id for u, _ in rows]
    last_attempt = dict(db.query(Attempt.user_id, func.max(Attempt.created_at)).filter(Attempt.user_id.in_(ids))
                        .group_by(Attempt.user_id).all()) if ids else {}
    last_game = dict(db.query(UserGameProgress.user_id, func.max(UserGameProgress.completed_at))
                     .filter(UserGameProgress.user_id.in_(ids)).group_by(UserGameProgress.user_id).all()) if ids else {}
    items = []
    for u, gid in rows:
        moments = [m for m in (last_attempt.get(u.id), last_game.get(u.id)) if m]
        items.append({**_student_brief(u), "group": {"id": gid, "name": groups.get(gid)} if gid else None,
                      "last_activity": max(moments) if moments else None})
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/students/{user_id}")
def student_profile(user_id: int, db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    u = db.query(User).filter(User.id == user_id).first()
    if u is None:
        raise HTTPException(status_code=404, detail="Ученик не найден")
    group = learning.group_of(db, u.id)

    progress_rows = db.query(UserGameProgress).filter(UserGameProgress.user_id == u.id).all()
    per_game: dict[str, dict] = {}
    for r in progress_rows:
        g = per_game.setdefault(r.game_id, {"game_id": r.game_id, "title": game_catalog.title_of(r.game_id) or r.game_id,
                                            "levels_completed": 0, "stars": 0, "last_at": None})
        if r.best_stars >= 1:
            g["levels_completed"] += 1
        g["stars"] += r.best_stars
        g["last_at"] = max(filter(None, [g["last_at"], r.completed_at]), default=None)

    attempts = db.query(Attempt).filter(Attempt.user_id == u.id).order_by(Attempt.created_at.desc()).limit(200).all()
    scenario_ids = {a.content_id for a in attempts if a.content_type == "game"}
    scenario_game = {}
    for s in db.query(GameScenario).filter(GameScenario.id.in_(scenario_ids)).all() if scenario_ids else []:
        scenario_game[s.id] = game_registry.game_for_template(s.template_key, (s.config or {}).get("mode"))
    by_type: dict[str, dict] = {}
    for a in attempts:
        t = by_type.setdefault(a.content_type, {"total": 0, "correct": 0})
        t["total"] += 1
        t["correct"] += 1 if a.is_correct else 0
    recent = []
    for a in attempts[:15]:
        label = {"task": "Задание", "diagnostic": "Диагностика", "exam": "Экзамен", "game": "Игра"}.get(a.content_type, a.content_type)
        if a.content_type == "game" and scenario_game.get(a.content_id):
            label = game_catalog.title_of(scenario_game[a.content_id])
        recent.append({"kind": a.content_type, "label": label, "is_correct": a.is_correct, "at": a.created_at})
    for r in sorted(progress_rows, key=lambda r: r.completed_at or datetime.min, reverse=True)[:15]:
        recent.append({"kind": "game_level", "label": f"{game_catalog.title_of(r.game_id) or r.game_id} — {r.level_id}",
                       "stars": r.best_stars, "at": r.completed_at})
    recent.sort(key=lambda x: x["at"] or datetime.min, reverse=True)

    # Освоение тем — только из пересчитанного mastery_state (не придумываем метрик).
    mastery = (db.query(MasteryState, Skill).join(Skill, Skill.id == MasteryState.skill_id)
               .filter(MasteryState.user_id == u.id).all())
    skills = [{"skill_id": s.id, "name": s.name, "level": m.level, "confidence": m.confidence,
               "sample_size": m.sample_size, "updated_at": m.updated_at} for m, s in mastery]

    current = learning.assignments_for(db, u, include_withdrawn=True)
    assignments = [learning.assignment_view(db, a, u.id) for a in current]
    # История: назначения, по которым ученик уже что-то выполнил, но которые
    # к нему больше не относятся (сменил группу) — выполненное не пропадает.
    current_ids = {a.id for a in current}
    former = (db.query(Assignment).join(AssignmentProgress, AssignmentProgress.assignment_id == Assignment.id)
              .filter(AssignmentProgress.user_id == u.id).all())
    assignments += [{**learning.assignment_view(db, a, u.id), "former": True} for a in former if a.id not in current_ids]
    route = learning.resolve_route(db, u)
    return {
        "student": {**_student_brief(u), "locale": u.locale},
        "group": {"id": group.id, "name": group.name} if group else None,
        "route": {"source": route["source"], "map": route["map"], "warnings": route["warnings"],
                  "done": len([s for s in route["stages"] if s["status"] == "done"]), "total": len(route["stages"])},
        "games": sorted(per_game.values(), key=lambda g: g["last_at"] or datetime.min, reverse=True),
        "attempts": by_type,
        "skills": skills,
        "assignments": assignments,
        "recent": recent[:20],
        "has_activity": bool(progress_rows or attempts),
    }


class StudentGroupBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    group_id: Optional[int] = None


@router.put("/students/{user_id}/group")
def set_student_group(user_id: int, body: StudentGroupBody, db: Session = Depends(get_db), _: Admin = Depends(CAN_MANAGE_PEOPLE)):
    u = db.query(User).filter(User.id == user_id).first()
    if u is None:
        raise HTTPException(status_code=404, detail="Ученик не найден")
    member = db.query(StudentGroupMember).filter(StudentGroupMember.user_id == u.id).first()
    if body.group_id is None:
        if member is not None:
            db.delete(member)
    else:
        group = _group_or_404(db, body.group_id)
        if group.archived_at is not None:
            raise HTTPException(status_code=409, detail="Группа в архиве")
        if member is None:
            db.add(StudentGroupMember(group_id=group.id, user_id=u.id))
        elif member.group_id != group.id:
            member.group_id = group.id
            member.joined_at = datetime.utcnow()
    db.commit()
    g = learning.group_of(db, u.id)
    return {"group": {"id": g.id, "name": g.name} if g else None}


# ===========================================================================
# Админка: сводка
# ===========================================================================

@router.get("/overview")
def overview(db: Session = Depends(get_db), _: Admin = Depends(CAN_VIEW)):
    active = db.query(Assignment).filter(Assignment.status == "active").all()
    summaries = [_assignment_summary(db, a) for a in active]
    maps = [_map_view(db, m) for m in db.query(LearningMap).filter(LearningMap.status != "archived").all()]
    groups = [_group_view(db, g) for g in db.query(StudentGroup).filter(StudentGroup.archived_at.is_(None)).all()]
    archived_games = game_registry.archived_ids(db)
    usage = learning.usage_by_game(db)
    students_total = db.query(func.count(User.id)).scalar()
    students_no_group = db.query(func.count(User.id)).outerjoin(
        StudentGroupMember, StudentGroupMember.user_id == User.id).filter(StudentGroupMember.id.is_(None)).scalar()
    default_maps = [m for m in maps if m["is_default"] and m["status"] == "published"]
    return {
        "assignments": {
            "active": len(summaries),
            "recipients": sum(s["recipients"] for s in summaries),
            "completed": sum(s["completed"] for s in summaries),
            "unavailable": [s for s in summaries if s["problem"]],
            "due_soon": sorted([s for s in summaries if s["due_at"]], key=lambda s: s["due_at"])[:5],
        },
        "maps": {
            "published": len([m for m in maps if m["status"] == "published"]),
            "drafts": len([m for m in maps if m["status"] == "draft"]),
            "default": [{"id": m["id"], "title": m["title"], "level": m["level"]} for m in default_maps],
            "problems": [m for m in maps if m["live_problems"] or (m["status"] == "draft" and m["draft_errors"])],
        },
        "groups": {
            "total": len(groups),
            "attention": [g for g in groups if any(w["code"] != "no_map" for w in g["warnings"])],
        },
        "students": {"total": students_total, "without_group": students_no_group},
        "games": {
            "total": len(game_catalog.get_catalog()),
            "archived": [{"id": gid, "title": game_catalog.title_of(gid), "maps": len(usage.get(gid, {}).get("maps", [])),
                          "assignments": usage.get(gid, {}).get("assignments", 0)} for gid in sorted(archived_games)],
        },
        # Без карты по умолчанию ученики всё равно учатся — по автоматическому маршруту.
        "independent_learning": {"default_map": bool(default_maps), "fallback": "auto_route"},
    }
