"""
Измерение результата (ВКР-10, docs/MEASUREMENT.md): сколько активного времени
уходит на одну цель — сданную самостоятельную проверку темы — с ИИ в занятиях и
без него. Только чтение и только сводные числа: ученики в отчёте не названы.
"""
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from statistics import median
from typing import Optional

from sqlalchemy.orm import Session

from app.models import Attempt, LearnerProfile, LessonVisit, Task, UserRole
from app.services import catalog, pilot

# Меньше стольких дошедших до цели в группе — ни медианы, ни процента.
MIN_GROUP = 10
# Начало первого визита шага восстанавливается по активному времени, поэтому оно
# может оказаться чуть позже первого ответа.
TRACKING_TOLERANCE = timedelta(seconds=60)


@dataclass
class Journey:
    """Путь одного ученика по одной теме."""
    start: tuple[int, int, Optional[str]]  # верных и всего в диагностике, уровень
    ai_available: bool
    ai_used: bool
    seconds: float  # всё активное время до сданной проверки (или до сейчас)
    days: Optional[int]  # от диагностики до сданной проверки; None — не дошёл
    steps: dict[str, float] = field(default_factory=dict)  # время первого прохождения шага


def _minutes(seconds: float) -> float:
    return round(seconds / 60, 1)


def _step_attempts(db: Session, entry, diagnostic_id: int, groups: dict) -> dict[int, dict[str, list]]:
    """user_id → шаг → ответы по порядку: (id, задание, когда, верно)."""
    found: dict[int, dict[str, list]] = {}

    def add(step, rows):
        for attempt_id, user_id, task_id, at, correct in rows:
            found.setdefault(user_id, {}).setdefault(step, []).append((attempt_id, task_id, at, correct))

    columns = (Attempt.id, Attempt.user_id, Attempt.task_id, Attempt.created_at, Attempt.is_correct)
    add("diagnostic", db.query(*columns).filter(
        Attempt.content_type == "diagnostic", Attempt.content_id == diagnostic_id).order_by(Attempt.id))
    for step, group_id in groups.items():
        task_ids = catalog.published_task_ids(db, Task.task_group_id == group_id)
        add(step, db.query(Attempt.id, Attempt.user_id, Attempt.content_id, Attempt.created_at, Attempt.is_correct)
            .filter(Attempt.content_type == "task", Attempt.content_id.in_(task_ids)).order_by(Attempt.id))
    return found


def _completed_at(rows: list, total: int) -> Optional[tuple[int, datetime]]:
    """Ответ, после которого первый проход шага полон: (id, когда)."""
    seen = set()
    for attempt_id, task_id, at, _ in rows:
        seen.add(task_id)
        if len(seen) == total:
            return attempt_id, at
    return None


def journeys(db: Session, skill_id: int, entry) -> tuple[list[Journey], dict[str, int]]:
    """Пути по теме и сколько учеников в отчёт не вошли (и почему)."""
    excluded = {"untracked": 0, "mixed_access": 0}
    diagnostic = catalog.active_diagnostic(db, skill_id)
    groups = {"practice": entry.practice_group_id, "recheck": entry.recheck_group_id}
    totals = {step: len(catalog.published_task_ids(db, Task.task_group_id == group_id))
              for step, group_id in groups.items()}
    totals["diagnostic"] = len(diagnostic.task_ids)
    attempts = _step_attempts(db, entry, diagnostic.id, groups)

    staff = {user_id for (user_id,) in db.query(UserRole.user_id)}
    levels = dict(db.query(LearnerProfile.user_id, LearnerProfile.level))
    visits: dict[int, list] = {}
    for visit in db.query(LessonVisit).filter(LessonVisit.skill_id == skill_id):
        visits.setdefault(visit.user_id, []).append(visit)

    result = []
    for user_id, steps in attempts.items():
        first_answers = steps.get("diagnostic")
        if not first_answers or user_id in staff:
            continue
        passing = pilot.passing_attempt(db, user_id, entry)
        passed_at = db.get(Attempt, passing).created_at if passing else None
        mine = [v for v in visits.get(user_id, [])
                if passed_at is None or v.started_at <= passed_at + timedelta(seconds=5)]

        # Время считается только у тех, кого измеряли с начала каждого шага.
        tracked = True
        for step, rows in steps.items():
            before = [row for row in rows if passing is None or row[0] <= passing]
            starts = [v.started_at for v in mine if v.step == step]
            if before and (not starts or min(starts) > before[0][2] + TRACKING_TOLERANCE):
                tracked = False
        if not tracked:
            excluded["untracked"] += 1
            continue
        # Группу задаёт практика: диагностику обычно проходят до оплаты, а помощник
        # нужен в занятиях. Без практики смотрим на остальные визиты.
        access = {v.ai_available for v in mine if v.step == "practice"} or {v.ai_available for v in mine}
        if len(access) > 1:
            excluded["mixed_access"] += 1
            continue

        diagnostic_answers: dict[int, bool] = {}
        for _, task_id, _, correct in first_answers:
            diagnostic_answers.setdefault(task_id, correct)

        spent = {}
        for step, rows in steps.items():
            done = _completed_at(rows, totals[step])
            if done:
                until = done[1] + timedelta(seconds=5)
                spent[step] = sum(v.active_ms for v in mine if v.step == step and v.started_at <= until) / 1000

        result.append(Journey(
            start=(sum(diagnostic_answers.values()), len(diagnostic_answers), levels.get(user_id)),
            ai_available=any(access),
            ai_used=any(v.ai_used for v in mine),
            seconds=sum(v.active_ms for v in mine) / 1000,
            days=(passed_at.date() - first_answers[0][2].date()).days + 1 if passed_at else None,
            steps=spent,
        ))
    return result, excluded


def _arm(rows: list[Journey]) -> dict:
    reached = [j for j in rows if j.days is not None]
    enough = len(reached) >= MIN_GROUP
    return {
        "started": len(rows), "reached": len(reached), "ai_used": sum(j.ai_used for j in rows),
        "median_minutes": _minutes(median(j.seconds for j in reached)) if enough else None,
        "median_days": median(j.days for j in reached) if enough else None,
    }


def compare(rows: list[Journey]) -> dict:
    """
    Одна тема. Сопоставимы ученики с одним стартом — результатом диагностики и
    уровнем; разница считается только по таким стартам, где дошедшие есть в обеих
    группах, с весом по меньшей из них.
    """
    strata: dict[tuple, dict[bool, list[Journey]]] = {}
    for journey in rows:
        strata.setdefault(journey.start, {False: [], True: []})[journey.ai_available].append(journey)

    matched = {False: 0, True: 0}
    saved = baseline = 0.0
    detail = []
    for start in sorted(strata, key=lambda s: (s[0], s[1], s[2] or "")):
        without, with_ai = strata[start][False], strata[start][True]
        detail.append({"correct": start[0], "total": start[1], "level": start[2],
                       "without_ai": _arm(without), "with_ai": _arm(with_ai)})
        plain = [j.seconds for j in without if j.days is not None]
        helped = [j.seconds for j in with_ai if j.days is not None]
        if plain and helped:
            weight = min(len(plain), len(helped))
            matched[False] += len(plain)
            matched[True] += len(helped)
            saved += weight * (median(plain) - median(helped))
            baseline += weight * median(plain)

    enough = min(matched.values()) >= MIN_GROUP and baseline > 0
    return {
        "without_ai": _arm([j for j in rows if not j.ai_available]),
        "with_ai": _arm([j for j in rows if j.ai_available]),
        "matched_without_ai": matched[False], "matched_with_ai": matched[True],
        # На сколько процентов меньше времени с ИИ; None — мало данных.
        "saved_percent": round(100 * saved / baseline, 1) if enough else None,
        "strata": detail,
    }


def report(db: Session) -> dict:
    topics, estimates = [], []
    excluded = {"untracked": 0, "mixed_access": 0}
    for skill, _, entry, _ in catalog.available(db):
        rows, skipped = journeys(db, skill.id, entry)
        for key, count in skipped.items():
            excluded[key] += count
        if not rows:
            continue
        topics.append({"skill_id": skill.id, "skill_name": skill.name, **compare(rows)})

        diagnostic = catalog.active_diagnostic(db, skill.id)
        task_ids = {
            "diagnostic": list(diagnostic.task_ids),
            "practice": catalog.published_task_ids(db, Task.task_group_id == entry.practice_group_id),
            "recheck": catalog.published_task_ids(db, Task.task_group_id == entry.recheck_group_id),
        }
        for step, ids in task_ids.items():
            # Оценка каталога — про занятие без помощника.
            measured = [j.steps[step] for j in rows if not j.ai_available and step in j.steps]
            estimate = sum(s or 0 for (s,) in db.query(Task.estimated_time_seconds).filter(Task.id.in_(ids)))
            enough = len(measured) >= MIN_GROUP
            estimates.append({
                "skill_id": skill.id, "skill_name": skill.name, "step": step,
                "estimate_minutes": _minutes(estimate), "learners": len(measured),
                "measured_minutes": _minutes(median(measured)) if enough else None,
                "ratio": round(median(measured) / estimate, 2) if enough and estimate else None,
            })
    return {"min_group": MIN_GROUP, "topics": topics, "excluded": excluded, "estimates": estimates}
