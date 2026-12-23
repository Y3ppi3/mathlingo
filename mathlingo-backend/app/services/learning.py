"""
Учебная архитектура: проверка карт, выбор маршрута ученика с запасными
вариантами и учёт выполнения назначений. Подробно — docs/LEARNING_ARCHITECTURE.md.

Разделение ответственности:
  * движок игры (фронтенд + game_catalog) — исполняет игру сам по себе;
  * каталог (game_registry) — что опубликовано;
  * карта (LearningMap/Version) — порядок и пререквизиты, ничего не запускает;
  * назначение (Assignment/Progress) — что ТРЕБУЕТСЯ и засчитано ли.

Общий прогресс ученика (user_game_progress, attempts) — источник «пройдено»
для маршрута; он вычисляется, а не хранится в карте, поэтому замена или
правка карты не может его сбросить. Выполнение назначения хранится отдельно
и пишется только результатом, полученным в контексте назначения.
"""
from __future__ import annotations

import re
from collections import defaultdict
from datetime import datetime
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Assignment, AssignmentAuthor, AssignmentProgress, Attempt, GameScenario, GroupOwner, LearningMap,
    LearningMapVersion, StudentGroup, StudentGroupMember, User, UserGameProgress,
)
from app.services import feature_flags, game_catalog, game_registry

# Ключ этапа уходит в адрес игры (?stage=…) — только латиница, цифры, _ и -.
STAGE_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

CONTENT_TYPES = ("game",)


# --------------------------------------------------------------------------
# Проверка карты
# --------------------------------------------------------------------------

def _issue(code: str, message: str, stage: Optional[str] = None) -> dict:
    return {"code": code, "message": message, "stage": stage}


def validate_stages(db: Session, stages, level: Optional[str] = None) -> dict:
    """
    Ошибки делают публикацию невозможной; предупреждения — нет. Порядок этапов
    в списке — порядок показа: пререквизит должен стоять раньше зависимого
    этапа, тогда список одновременно и топологически упорядочен, и без циклов
    (цикл неизбежно нарушает порядок), и все этапы достижимы.
    """
    errors: list[dict] = []
    warnings: list[dict] = []
    if not isinstance(stages, list) or not stages:
        return {"errors": [_issue("empty_map", "В карте нет ни одного этапа")], "warnings": []}

    archived = game_registry.archived_ids(db)
    seen_keys: dict[str, int] = {}
    seen_content: dict[tuple, str] = {}
    for index, stage in enumerate(stages):
        if not isinstance(stage, dict):
            errors.append(_issue("invalid_stage", f"Этап №{index + 1} имеет неверный формат"))
            continue
        key = str(stage.get("key") or "").strip()
        label = stage.get("title") or key or f"№{index + 1}"
        if not key:
            errors.append(_issue("missing_key", f"У этапа «{label}» нет идентификатора"))
            continue
        if not STAGE_KEY_RE.match(key):
            errors.append(_issue("invalid_key", f"Идентификатор «{key}»: только латиница, цифры, «_» и «-», до 64 символов", key))
            continue
        if key in seen_keys:
            errors.append(_issue("duplicate_key", f"Идентификатор «{key}» повторяется", key))
            continue
        seen_keys[key] = index
        if not str(stage.get("title") or "").strip():
            errors.append(_issue("missing_title", f"У этапа «{key}» нет названия", key))

        content = stage.get("content") or {}
        ctype, cid = content.get("type"), str(content.get("id") or "")
        if ctype not in CONTENT_TYPES:
            errors.append(_issue("unsupported_content", f"Этап «{label}»: неподдерживаемый тип содержимого «{ctype}»", key))
        elif game_catalog.entry_of(cid) is None:
            errors.append(_issue("unknown_content", f"Этап «{label}»: игры «{cid}» нет в каталоге", key))
        else:
            if cid in archived:
                errors.append(_issue("archived_content", f"Этап «{label}»: игра «{game_catalog.title_of(cid)}» снята с публикации", key))
            if (ctype, cid) in seen_content:
                errors.append(_issue("duplicate_content", f"Игра «{game_catalog.title_of(cid)}» уже есть в этапе «{seen_content[(ctype, cid)]}»", key))
            else:
                seen_content[(ctype, cid)] = label
            entry = game_catalog.entry_of(cid)
            if level and entry and level not in entry["levels"]:
                warnings.append(_issue("level_mismatch", f"Этап «{label}»: игра рассчитана на уровни {', '.join(entry['levels'])}, а карта — на «{level}»", key))

        requires = stage.get("requires") or []
        if not isinstance(requires, list):
            errors.append(_issue("invalid_requires", f"Этап «{label}»: пререквизиты должны быть списком", key))
            continue
        for req in requires:
            if req == key:
                errors.append(_issue("self_requirement", f"Этап «{label}» требует сам себя", key))

    # Пререквизиты — после того, как известны все ключи.
    for index, stage in enumerate(stages):
        if not isinstance(stage, dict):
            continue
        key = str(stage.get("key") or "").strip()
        for req in stage.get("requires") or []:
            if req == key:
                continue
            if req not in seen_keys:
                errors.append(_issue("missing_requirement", f"Этап «{stage.get('title') or key}» требует несуществующий этап «{req}»", key))
            elif seen_keys[req] > index:
                errors.append(_issue("invalid_order", f"Этап «{stage.get('title') or key}» требует этап «{req}», который стоит позже: переставьте этапы (или это цикл)", key))

    if _has_cycle(stages):
        errors.append(_issue("cycle", "Пререквизиты образуют цикл — часть этапов никогда не откроется"))
    return {"errors": errors, "warnings": warnings}


def _has_cycle(stages) -> bool:
    graph = {s.get("key"): [r for r in (s.get("requires") or []) if r != s.get("key")]
             for s in stages if isinstance(s, dict) and s.get("key")}
    state: dict[str, int] = {}

    def visit(node) -> bool:
        if state.get(node) == 1:
            return True
        if state.get(node) == 2 or node not in graph:
            return False
        state[node] = 1
        if any(visit(n) for n in graph[node]):
            return True
        state[node] = 2
        return False

    return any(visit(n) for n in list(graph))


def latest_version(db: Session, map_id: int) -> Optional[LearningMapVersion]:
    return (db.query(LearningMapVersion).filter(LearningMapVersion.map_id == map_id)
            .order_by(LearningMapVersion.version.desc()).first())


def version_of(db: Session, map_id: int, version: Optional[int]) -> Optional[LearningMapVersion]:
    if version is None:
        return latest_version(db, map_id)
    return db.query(LearningMapVersion).filter(
        LearningMapVersion.map_id == map_id, LearningMapVersion.version == version).first()


def publish(db: Session, lmap: LearningMap, admin_id: Optional[int]) -> LearningMapVersion:
    report = validate_stages(db, lmap.draft_stages, lmap.level)
    if report["errors"]:
        raise ValueError(report)
    now = datetime.utcnow()
    lmap.published_version = (lmap.published_version or 0) + 1
    version = LearningMapVersion(
        map_id=lmap.id, version=lmap.published_version, title=lmap.title,
        stages=lmap.draft_stages, published_by_admin_id=admin_id, published_at=now,
    )
    lmap.status = "published"
    lmap.published_at = now
    lmap.archived_at = None
    lmap.updated_at = now
    db.add(version)
    db.commit()
    db.refresh(version)
    return version


# --------------------------------------------------------------------------
# Общий прогресс ученика
# --------------------------------------------------------------------------

def completed_games(db: Session, user_id: int) -> set[str]:
    """Игры, в которых ученик хоть раз добился результата (общий прогресс)."""
    done = {row[0] for row in db.query(UserGameProgress.game_id).filter(
        UserGameProgress.user_id == user_id, UserGameProgress.best_stars >= 1).distinct()}
    # Сценарные игры пишут attempts(content_type="game", content_id=сценарий).
    # Уникальность — по целочисленному id сценария в подзапросе, а не DISTINCT
    # по (template_key, config): у типа json в PostgreSQL нет оператора
    # равенства, и такой запрос там падает (SQLite это прощал). Каждый
    # сценарий выбирается один раз по первичному ключу, сколько бы успешных
    # попыток у ученика ни было.
    solved_scenarios = (db.query(Attempt.content_id)
                        .filter(Attempt.user_id == user_id, Attempt.content_type == "game",
                                Attempt.is_correct.is_(True))
                        .subquery())
    rows = (db.query(GameScenario.template_key, GameScenario.config)
            .filter(GameScenario.id.in_(select(solved_scenarios.c.content_id)))
            .all())
    for template_key, config in rows:
        game_id = game_registry.game_for_template(template_key, (config or {}).get("mode"))
        if game_id:
            done.add(game_id)
    return done


def group_of(db: Session, user_id: int) -> Optional[StudentGroup]:
    member = db.query(StudentGroupMember).filter(StudentGroupMember.user_id == user_id).first()
    if member is None:
        return None
    group = db.query(StudentGroup).filter(StudentGroup.id == member.group_id).first()
    return group if group is not None and group.archived_at is None else None


# --------------------------------------------------------------------------
# Назначения
# --------------------------------------------------------------------------

def _visible(db: Session, user: User, rows: list[Assignment], group: Optional[StudentGroup]) -> list[Assignment]:
    """
    Темы — часть кабинетов преподавателей: без флага их нет. Личное назначение
    преподавателя действует, пока ученик в его неархивной группе: выход,
    исключение, перевод и архив его скрывают.
    """
    personal = [a.id for a in rows if a.target_type == "user"]
    if not personal and not any(a.content_type == "topic" for a in rows):
        return rows
    # Таблицы ролей читаются только при включённых кабинетах преподавателей.
    if not feature_flags.is_enabled(db, "teacher_accounts", user=user):
        return [a for a in rows if a.content_type != "topic"]
    if not personal:
        return rows
    authors = dict(db.query(AssignmentAuthor.assignment_id, AssignmentAuthor.user_id)
                   .filter(AssignmentAuthor.assignment_id.in_(personal)))
    if not authors:
        return rows
    owner = db.get(GroupOwner, group.id) if group else None
    teacher = owner.teacher_user_id if owner else None
    return [a for a in rows if a.id not in authors or authors[a.id] == teacher]


def assignments_for(db: Session, user: User, include_withdrawn: bool = False) -> list[Assignment]:
    group = group_of(db, user.id)
    q = db.query(Assignment).filter(
        ((Assignment.target_type == "user") & (Assignment.target_id == user.id))
        | ((Assignment.target_type == "group") & (Assignment.target_id == (group.id if group else -1)))
    )
    if not include_withdrawn:
        q = q.filter(Assignment.status == "active")
    return _visible(db, user, q.order_by(Assignment.created_at.desc()).all(), group)


def _topics(db: Session, a: Assignment, user_ids: list[int]):
    from app.services import topic_assignments  # pilot уже импортирует этот модуль

    return topic_assignments.Topics(db, [a], user_ids)


def required_stages(db: Session, a: Assignment, topics=None) -> tuple[list[dict], Optional[dict]]:
    """Этапы, которые требует назначение, и причина недоступности (или None)."""
    if a.content_type == "topic":
        return (topics or _topics(db, a, [])).required(a)
    if a.content_type == "game":
        entry = game_catalog.entry_of(a.content_id)
        if entry is None:
            return [], {"code": "content_missing", "message": "Игра удалена из каталога"}
        stage = {"key": "game", "title": entry["title"], "content": {"type": "game", "id": a.content_id}, "requires": []}
        if not game_registry.is_available(db, a.content_id):
            return [stage], {"code": "content_archived", "message": f"Игра «{entry['title']}» снята с публикации"}
        return [stage], None
    if a.content_type == "map":
        lmap = db.query(LearningMap).filter(LearningMap.id == _int(a.content_id)).first()
        if lmap is None:
            return [], {"code": "content_missing", "message": "Карта удалена"}
        version = version_of(db, lmap.id, a.map_version)
        if version is None:
            return [], {"code": "version_missing", "message": "Назначенная версия карты не найдена"}
        if lmap.status == "archived":
            return list(version.stages), {"code": "map_archived", "message": f"Карта «{lmap.title}» перенесена в архив"}
        archived = game_registry.archived_ids(db)
        broken = [s for s in version.stages
                  if s["content"]["id"] in archived or game_catalog.entry_of(s["content"]["id"]) is None]
        if broken:
            names = ", ".join(s["title"] for s in broken)
            return list(version.stages), {"code": "content_archived", "message": f"Недоступны этапы: {names}"}
        return list(version.stages), None
    return [], {"code": "unsupported_content", "message": "Неподдерживаемый тип назначения"}


def _int(value) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return -1


def _topic_view(a: Assignment, user_id: int, topics) -> dict:
    progress = topics.progress(a, user_id)
    stages = topics.stages(a, progress)
    problem = topics.required(a)[1]
    completed = progress["state"] == "completed"
    status_ = ("completed" if completed else "withdrawn" if a.status == "withdrawn"
               else "unavailable" if problem else "active")
    return {
        "id": a.id, "title": a.title, "note": a.note, "due_at": a.due_at,
        "content_type": a.content_type, "content_id": a.content_id, "map_version": None,
        "target_type": a.target_type, "target_id": a.target_id, "created_at": a.created_at,
        "status": status_, "state": progress["state"], "problem": None if completed else problem, "stages": stages,
        # Сдавшему проверку практика по диагностике могла и не понадобиться.
        "done_count": len(stages) if completed else len(progress["done"]), "total_count": len(stages),
        "completed_at": progress["completed_at"],
    }


def assignment_view(db: Session, a: Assignment, user_id: int, topics=None) -> dict:
    """topics — заранее загруженные темы (topic_assignments.Topics), если учеников много."""
    if a.content_type == "topic":
        return _topic_view(a, user_id, topics or _topics(db, a, [user_id]))
    stages, problem = required_stages(db, a)
    progress = db.query(AssignmentProgress).filter(
        AssignmentProgress.assignment_id == a.id, AssignmentProgress.user_id == user_id).first()
    done = set(progress.done if progress else [])
    stage_views = _stage_statuses(stages, done, game_registry.archived_ids(db))
    if progress and progress.completed_at:
        status_ = "completed"
    elif a.status == "withdrawn":
        status_ = "withdrawn"
    elif problem:
        status_ = "unavailable"
    else:
        status_ = "active"
    return {
        "id": a.id, "title": a.title, "note": a.note, "due_at": a.due_at,
        "content_type": a.content_type, "content_id": a.content_id, "map_version": a.map_version,
        "target_type": a.target_type, "target_id": a.target_id, "created_at": a.created_at,
        "status": status_, "problem": problem, "stages": stage_views,
        "done_count": len([s for s in stages if s["key"] in done]), "total_count": len(stages),
        "completed_at": progress.completed_at if progress else None,
    }


def _game_brief(game_id: str) -> Optional[dict]:
    entry = game_catalog.entry_of(game_id)
    if entry is None:
        return None
    return {"id": entry["id"], "title": entry["title"], "icon": entry["icon"], "launch": entry["launch"]}


def record_evidence(db: Session, user: User, assignment_id: int, game_id: str,
                    stage_key: Optional[str], evidence: dict) -> dict:
    """
    Засчитывает результат, полученный в контексте назначения. Результат уже
    сохранён в общий прогресс — здесь только отметка выполнения; при отказе
    возвращается причина, общий прогресс от этого не страдает.
    """
    a = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    if a is None or a.status != "active":
        return {"recorded": False, "reason": "assignment_inactive"}
    if a not in assignments_for(db, user):
        return {"recorded": False, "reason": "not_assigned"}
    stages, problem = required_stages(db, a)
    if problem and problem["code"] in ("content_missing", "version_missing", "map_archived", "unsupported_content"):
        return {"recorded": False, "reason": problem["code"]}
    key = "game" if a.content_type == "game" else stage_key
    stage = next((s for s in stages if s["key"] == key), None)
    if stage is None or stage["content"]["id"] != game_id:
        return {"recorded": False, "reason": "stage_mismatch"}
    if not game_registry.is_available(db, game_id):
        return {"recorded": False, "reason": "content_archived"}

    progress = db.query(AssignmentProgress).filter(
        AssignmentProgress.assignment_id == a.id, AssignmentProgress.user_id == user.id).first()
    if progress is None:
        progress = AssignmentProgress(assignment_id=a.id, user_id=user.id, done=[], evidence=[])
        db.add(progress)
    done = list(progress.done or [])
    statuses = {v["key"]: v["status"] for v in _stage_statuses(stages, set(done), game_registry.archived_ids(db))}
    if statuses.get(key) == "locked":
        return {"recorded": False, "reason": "stage_locked"}
    now = datetime.utcnow()
    if key not in done:
        done.append(key)
        progress.done = done
        progress.evidence = list(progress.evidence or []) + [{"stage": key, "game_id": game_id, "at": now.isoformat(), **evidence}]
    if not problem and all(s["key"] in done for s in stages) and progress.completed_at is None:
        progress.completed_at = now
    progress.updated_at = now
    db.commit()
    return {"recorded": True, "completed": progress.completed_at is not None}


# --------------------------------------------------------------------------
# Маршрут ученика: порядок запасных вариантов
# --------------------------------------------------------------------------

def _map_candidate(db: Session, a: Assignment) -> tuple[Optional[LearningMapVersion], Optional[dict]]:
    lmap = db.query(LearningMap).filter(LearningMap.id == _int(a.content_id)).first()
    if lmap is None:
        return None, {"code": "assigned_map_missing", "message": "Назначенная карта удалена"}
    if lmap.status == "archived":
        return None, {"code": "assigned_map_archived", "message": f"Назначенная карта «{lmap.title}» в архиве"}
    version = version_of(db, lmap.id, a.map_version)
    if version is None:
        return None, {"code": "assigned_map_version_missing", "message": f"Версия карты «{lmap.title}» не найдена"}
    return version, None


def resolve_route(db: Session, user: User) -> dict:
    """
    1. карта, назначенная лично ученику (самое свежее действующее назначение);
    2. карта, назначенная его группе;
    3. опубликованная карта по умолчанию (сначала для уровня ученика, затем общая);
    4. маршрут, собранный автоматически из опубликованного каталога по уровню;
    5. каталог целиком (если по уровню ничего нет).
    Негодная настройка на шаге 1–2 не прячется: она уходит в warnings, а
    выбор идёт дальше. Ограничения (снятые игры) действуют на всех шагах.
    """
    warnings: list[dict] = []
    archived = game_registry.archived_ids(db)
    group = group_of(db, user.id)
    chosen: Optional[tuple[str, LearningMapVersion, Optional[int]]] = None

    for target_type, target_id, source in (("user", user.id, "individual"), ("group", group.id if group else None, "group")):
        if target_id is None:
            continue
        maps = (db.query(Assignment).filter(
            Assignment.target_type == target_type, Assignment.target_id == target_id,
            Assignment.content_type == "map", Assignment.status == "active")
            .order_by(Assignment.created_at.desc()).all())
        for a in maps:
            version, problem = _map_candidate(db, a)
            if version is not None:
                chosen = (source, version, a.id)
                break
            warnings.append({**problem, "assignment_id": a.id})
        if chosen:
            break

    if chosen is None:
        defaults = db.query(LearningMap).filter(
            LearningMap.is_default.is_(True), LearningMap.status == "published").all()
        defaults.sort(key=lambda m: (m.level != user.level, m.level is not None, -m.id))
        for lmap in defaults:
            if lmap.level not in (None, user.level):
                continue
            version = latest_version(db, lmap.id)
            if version is not None:
                chosen = ("default", version, None)
                break

    done_games = completed_games(db, user.id)
    if chosen is not None:
        source, version, assignment_id = chosen
        if assignment_id is not None:
            # Карта из назначения: «пройдено» — только то, что засчитано в
            # назначение. Самостоятельная игра его не закрывает, и маршрут не
            # должен показывать обратное (иначе следующий этап выглядел бы
            # открытым, а сервер отклонял бы его как закрытый).
            progress = db.query(AssignmentProgress).filter(
                AssignmentProgress.assignment_id == assignment_id, AssignmentProgress.user_id == user.id).first()
            done_keys = set(progress.done or []) if progress else set()
        else:
            done_keys = _keys_done_by_games(version.stages, done_games)
        stages = _stage_statuses(version.stages, done_keys, archived)
        return {
            "source": source, "map": {"id": version.map_id, "version": version.version, "title": version.title},
            "assignment_id": assignment_id, "stages": stages, "warnings": warnings,
        }

    catalog = [g for g in game_catalog.get_catalog() if g["id"] not in archived]
    by_level = [g for g in catalog if user.level in g["levels"]] if user.level else catalog
    source = "auto" if by_level else "catalog"
    pool = by_level or catalog
    stages = [{"key": g["id"], "title": g["title"], "content": {"type": "game", "id": g["id"]}, "requires": [],
               "category": g["category"]} for g in pool]
    return {
        "source": source, "map": None, "assignment_id": None,
        "stages": _stage_statuses(stages, _keys_done_by_games(stages, done_games), archived), "warnings": warnings,
    }


def _stage_statuses(stages: list[dict], done_keys: set[str], archived: set[str]) -> list[dict]:
    """
    Статусы этапов — одно правило для маршрута, назначения и записи результата.
    done_keys — ключи пройденных этапов (откуда они — решает вызывающий: общий
    прогресс для маршрута без назначения, отметки назначения — для назначения).
    """
    status_by_key: dict[str, str] = {}
    out = []
    for s in stages:
        cid = s["content"]["id"]
        if s["key"] in done_keys:
            st = "done"
        elif cid in archived or game_catalog.entry_of(cid) is None:
            st = "unavailable"
        # Недоступный пререквизит не держит следующие этапы: ограничение
        # касается самой снятой игры, а не всего маршрута.
        elif all(status_by_key.get(r) in ("done", "unavailable") for r in s.get("requires") or []):
            st = "available"
        else:
            st = "locked"
        status_by_key[s["key"]] = st
        out.append({**s, "status": st, "game": _game_brief(cid)})
    return out


def _keys_done_by_games(stages: list[dict], done_games: set[str]) -> set[str]:
    """Этапы, чья игра пройдена в общем прогрессе (маршрут без назначения)."""
    return {s["key"] for s in stages if s["content"]["id"] in done_games}


def usage_by_game(db: Session) -> dict[str, dict]:
    """Где игра используется: опубликованные/черновые карты и действующие назначения."""
    usage: dict[str, dict] = defaultdict(lambda: {"maps": [], "assignments": 0})
    for lmap in db.query(LearningMap).filter(LearningMap.status != "archived").all():
        version = latest_version(db, lmap.id)
        ids = {s["content"]["id"] for s in (lmap.draft_stages or []) if isinstance(s, dict) and s.get("content")}
        if version:
            ids |= {s["content"]["id"] for s in version.stages}
        for gid in ids:
            usage[gid]["maps"].append({"id": lmap.id, "title": lmap.title, "status": lmap.status})
    for a in db.query(Assignment).filter(Assignment.status == "active").all():
        if a.content_type == "game":
            usage[a.content_id]["assignments"] += 1
        elif a.content_type == "map":
            version = version_of(db, _int(a.content_id), a.map_version)
            for s in (version.stages if version else []):
                usage[s["content"]["id"]]["assignments"] += 1
    return usage
