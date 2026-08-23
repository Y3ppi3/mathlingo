# app/services/student_dashboard.py
"""
R4: сводка ученика (Dashboard.tsx) — раньше "Последняя активность",
"Прогресс по разделам" и очки были захардкожены на фронтенде (STATS/
RECENT/TOPICS_PROGRESS), а /gamification/progress, который фронтенд уже
пытался дёргать, не существовал вовсе. Здесь — реальные данные поверх
attempts/mastery_state/user_progress, теми же принципами, что и
app/services/dashboard.py (админский dashboard, R3 task 7): SQL-агрегация
там, где это оправдано, без лишних N+1.

Про две половины активности. Тематические игры (launch.kind == "subject":
«Падение производных», «Приближение», …) пишут попытки в attempts, а игры с
внутренним маршрутом — а их большинство — в user_game_progress и
game_sessions (см. game_catalog.internal_ids). Пока сводка считалась только
по attempts, ученик с двумя десятками пройденных игр видел дашборд, где их
нет вовсе. Поэтому обе половины сводятся здесь вместе.
"""
from datetime import date, timedelta

from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.models import (
    Attempt, Diagnostic, ExamTask, GameScenario, MasteryState, Skill, Task,
    UserGameProgress, UserProgress,
)
from app.services import game_catalog

RECENT_ACTIVITY_LIMIT = 10
STREAK_LOOKBACK = 500  # с запасом для реалистичного стрика

# Порядок соответствует MasteryState.level (см. app/services/mastery.py
# LEVELS_ORDER) — процент используется как наглядный "прогресс по теме"
# для карточки на дашборде, а не как отдельная метрика самого mastery-
# алгоритма (confidence там про другое — уверенность оценки, не прогресс).
LEVEL_PROGRESS_PCT = {"basic": 33, "standard": 66, "advanced": 100}

# template_key сценария -> id игры в КАТАЛОГЕ. Названия и иконки берутся
# оттуда, а не из словаря здесь: собственный список названий уже дважды
# расходился с каталогом и показывал ученику сырые внутренние имена вроде
# «Игра: DerivFall».
SCENARIO_GAME_IDS = {
    "derivfall": "deriv-fall",
    "integralbuilder": "integral-builder",
}

# MathLab — один template_key на несколько режимов (см.
# app/services/game_config.py), и каждый режим это отдельная игра каталога.
# Без учёта mode вся активность MathLab выглядела бы одинаково.
MATHLAB_GAME_IDS = {
    "limits": "limits-approach",
    "series": "series-filling",
    "slopefield": "slope-field",
}

# Режимы MathLab, которых нет в каталоге отдельными играми: ученик до них не
# доходит (в GamePage таких маршрутов нет), но сценарий с таким mode в базе
# возможен, и лента не должна показывать сырой template_key.
MATHLAB_FALLBACK_TITLES = {
    "derivatives": "Математическая лаборатория: производные",
    "integrals": "Математическая лаборатория: интегралы",
}

UNKNOWN_GAME_TITLE = "Игра"
NO_TOPIC = "Без темы"

# ExamTask.exam хранит латиницей (см. ExamTask.EXAMS), а ученику показываем
# привычные русские названия.
EXAM_LABELS = {"ege": "ЕГЭ", "oge": "ОГЭ"}


def _scenario_game_id(scenario: GameScenario) -> str | None:
    """id игры каталога для сценария; None — если режима нет в каталоге."""
    if scenario.template_key == "mathlab":
        return MATHLAB_GAME_IDS.get((scenario.config or {}).get("mode"))
    return SCENARIO_GAME_IDS.get(scenario.template_key)


def _game_presentation(game_id: str | None) -> tuple[str, str, str | None]:
    """(название, тема, иконка) игры каталога. Тема игры — её категория."""
    entry = game_catalog.entry_of(game_id) if game_id else None
    if entry is None:
        return UNKNOWN_GAME_TITLE, NO_TOPIC, "🎮"
    return entry["title"], entry.get("category") or NO_TOPIC, entry.get("icon")


def get_points(db: Session, user_id: int) -> int:
    progress = db.query(UserProgress).filter(UserProgress.user_id == user_id).first()
    return progress.total_points if progress else 0


def _activity_dates(db: Session, user_id: int) -> list[date]:
    """
    Дни, в которые ученик что-то делал: и попытки, и пройденные уровни игр.
    Пока считались только attempts, ежедневная игра стрик не поддерживала —
    а игры и есть основной способ заниматься здесь.

    date() делаем на стороне Python, а не в SQL: SQLite и Postgres по-разному
    работают с датами (та же причина, что и func.cast(...) в
    app/services/dashboard.py game_completion_summary).
    """
    stamps = [
        r[0] for r in db.query(Attempt.created_at)
        .filter(Attempt.user_id == user_id)
        .order_by(Attempt.created_at.desc())
        .limit(STREAK_LOOKBACK).all()
        if r[0] is not None
    ]
    stamps += [
        r[0] for r in db.query(UserGameProgress.completed_at)
        .filter(UserGameProgress.user_id == user_id)
        .order_by(UserGameProgress.completed_at.desc())
        .limit(STREAK_LOOKBACK).all()
        if r[0] is not None
    ]
    return sorted({s.date() for s in stamps}, reverse=True)


def _calc_streak_days(db: Session, user_id: int) -> int:
    activity_dates = _activity_dates(db, user_id)
    if not activity_dates:
        return 0

    today = date.today()
    if activity_dates[0] not in (today, today - timedelta(days=1)):
        # Последняя активность не сегодня и не вчера — стрик прерван.
        return 0

    streak = 0
    expected = activity_dates[0]
    for d in activity_dates:
        if d != expected:
            break
        streak += 1
        expected = d - timedelta(days=1)
    return streak


def activity_stats(db: Session, user_id: int) -> dict:
    # Считает БАЗА. Раньше здесь был .all() по всем попыткам ученика с
    # подсчётом в Python — на каждый показ дашборда все его строки ехали в
    # память, хотя нужны три числа.
    total, correct, time_ms = db.query(
        func.count(Attempt.id),
        func.coalesce(func.sum(case((Attempt.is_correct.is_(True), 1), else_=0)), 0),
        func.coalesce(func.sum(func.coalesce(Attempt.time_spent_ms, 0)), 0),
    ).filter(Attempt.user_id == user_id).one()

    games, levels, stars = db.query(
        func.count(func.distinct(UserGameProgress.game_id)),
        func.count(UserGameProgress.id),
        func.coalesce(func.sum(UserGameProgress.best_stars), 0),
    ).filter(UserGameProgress.user_id == user_id).one()

    return {
        "total_attempts": int(total or 0),
        "accuracy_pct": round(int(correct or 0) / total * 100) if total else 0,
        "streak_days": _calc_streak_days(db, user_id),
        # Минуты, а не часы: у обычного ученика часы дают «0.1 ч», что не
        # читается. Округление до часов, где уместно, делает фронтенд.
        "total_time_minutes": round(int(time_ms or 0) / 60000),
        "total_points": get_points(db, user_id),
        "games_played": int(games or 0),
        "game_levels_done": int(levels or 0),
        "game_stars": int(stars or 0),
    }


def _attempt_items(db: Session, user_id: int, limit: int) -> list[dict]:
    attempts = (
        db.query(Attempt)
        .filter(Attempt.user_id == user_id)
        .order_by(Attempt.created_at.desc())
        .limit(limit)
        .all()
    )
    if not attempts:
        return []

    # content_id — generic-ссылка (см. app/models.py Attempt), поэтому
    # заголовки резолвятся батч-запросом на каждый content_type, а не по
    # одному запросу на попытку.
    by_type: dict[str, set[int]] = {}
    for a in attempts:
        by_type.setdefault(a.content_type, set()).add(a.content_id)

    titles: dict[tuple[str, int], str] = {}
    topics: dict[tuple[str, int], str] = {}
    icons: dict[tuple[str, int], str | None] = {}

    def rows_of(model, content_type):
        """Батч-выборка по id одного content_type; пустой список без запроса."""
        ids = by_type.get(content_type)
        return db.query(model).filter(model.id.in_(ids)).all() if ids else []

    for t in rows_of(Task, "task"):
        titles[("task", t.id)] = t.title

    for g in rows_of(GameScenario, "game"):
        game_id = _scenario_game_id(g)
        if game_id is None and g.template_key == "mathlab":
            mode = (g.config or {}).get("mode")
            fallback = MATHLAB_FALLBACK_TITLES.get(mode)
            if fallback:
                titles[("game", g.id)] = fallback
                topics[("game", g.id)] = "Математический анализ"
                icons[("game", g.id)] = "🎮"
                continue
        title, topic, icon = _game_presentation(game_id)
        titles[("game", g.id)] = title
        topics[("game", g.id)] = topic
        icons[("game", g.id)] = icon

    for d in rows_of(Diagnostic, "diagnostic"):
        titles[("diagnostic", d.id)] = "Диагностика по теме"

    # Попытки тренажёра экзамена раньше не резолвились вовсе и показывались
    # безымянным «Заданием» — при том что у них есть и номер, и тема.
    for e in rows_of(ExamTask, "exam"):
        exam = EXAM_LABELS.get(e.exam, "Экзамен")
        number = f", задание {e.task_number}" if e.task_number else ""
        titles[("exam", e.id)] = f"{exam}{number}"
        if e.topic:
            topics[("exam", e.id)] = e.topic

    skill_ids = {a.skill_id for a in attempts if a.skill_id is not None}
    skills = {s.id: s.name for s in db.query(Skill).filter(Skill.id.in_(skill_ids)).all()} if skill_ids else {}

    items = []
    for a in attempts:
        key = (a.content_type, a.content_id)
        items.append({
            "id": a.id,
            "kind": "game" if a.content_type == "game" else a.content_type,
            "title": titles.get(key, "Задание"),
            "topic": skills.get(a.skill_id) or topics.get(key, NO_TOPIC),
            "icon": icons.get(key),
            "is_correct": a.is_correct,
            "stars": None,
            "time_spent_ms": a.time_spent_ms,
            "created_at": a.created_at,
        })
    return items


def _game_level_items(db: Session, user_id: int, limit: int) -> list[dict]:
    """Пройденные уровни игр с внутренним маршрутом — их нет в attempts."""
    rows = (
        db.query(UserGameProgress)
        .filter(UserGameProgress.user_id == user_id)
        .order_by(UserGameProgress.completed_at.desc())
        .limit(limit)
        .all()
    )
    items = []
    for r in rows:
        if r.completed_at is None:
            continue
        title, topic, icon = _game_presentation(r.game_id)
        items.append({
            "id": r.id,
            "kind": "game",
            "title": title,
            "topic": topic,
            "icon": icon,
            # У игрового уровня нет «верно/неверно» — есть звёзды. Раньше
            # игровая строка показывалась как «Верно», что ничего не значило.
            "is_correct": None,
            "stars": r.best_stars,
            "time_spent_ms": None,
            "created_at": r.completed_at,
        })
    return items


def recent_activity(db: Session, user_id: int, limit: int = RECENT_ACTIVITY_LIMIT) -> list:
    # Берём по limit из каждой половины и подрезаем после слияния: какая из
    # них окажется свежее, заранее неизвестно.
    merged = _attempt_items(db, user_id, limit) + _game_level_items(db, user_id, limit)
    merged.sort(key=lambda i: i["created_at"], reverse=True)
    return merged[:limit]


def games_progress(db: Session, user_id: int) -> list:
    """
    Игровой прогресс по категориям каталога: сколько игр начато и сколько
    звёзд собрано. Даёт на дашборде то, чего там не было совсем, — картину по
    основному способу заниматься.
    """
    rows = (
        db.query(
            UserGameProgress.game_id,
            func.count(UserGameProgress.id).label("levels"),
            func.coalesce(func.sum(UserGameProgress.best_stars), 0).label("stars"),
        )
        .filter(UserGameProgress.user_id == user_id)
        .group_by(UserGameProgress.game_id)
        .all()
    )
    if not rows:
        return []

    by_category: dict[str, dict] = {}
    for r in rows:
        entry = game_catalog.entry_of(r.game_id)
        if entry is None:
            continue  # игра исчезла из каталога — в отчёт сырой id не пускаем
        bucket = by_category.setdefault(
            entry["category"],
            {"category": entry["category"], "games": 0, "levels": 0, "stars": 0, "max_stars": 0},
        )
        bucket["games"] += 1
        bucket["levels"] += int(r.levels or 0)
        bucket["stars"] += int(r.stars or 0)
        # Потолок — 3★ за уровень: показывает, сколько ещё можно добрать.
        bucket["max_stars"] += int(r.levels or 0) * 3

    return sorted(by_category.values(), key=lambda b: -b["stars"])


def topics_progress(db: Session, user_id: int) -> list:
    states = db.query(MasteryState).filter(MasteryState.user_id == user_id).all()
    if not states:
        return []

    skill_ids = [s.skill_id for s in states]
    skills = {s.id: s.name for s in db.query(Skill).filter(Skill.id.in_(skill_ids)).all()}

    # "done" — сколько попыток реально было по теме (не ограничено окном
    # пересчёта mastery, см. WINDOW_SIZE в app/services/mastery.py — там
    # sample_size считает только последние 10, здесь нужна честная сумма).
    done_counts = dict(
        db.query(Attempt.skill_id, func.count(Attempt.id))
        .filter(Attempt.user_id == user_id, Attempt.skill_id.in_(skill_ids))
        .group_by(Attempt.skill_id)
        .all()
    )

    return [
        {
            "skill_id": s.skill_id,
            "skill_name": skills.get(s.skill_id, "?"),
            "level": s.level,
            "progress_pct": LEVEL_PROGRESS_PCT.get(s.level, 0),
            "done": done_counts.get(s.skill_id, 0),
        }
        for s in states
        if s.skill_id in skills
    ]
