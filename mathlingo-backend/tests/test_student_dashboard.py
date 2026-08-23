# tests/test_student_dashboard.py
"""
R4: GET /gamification/dashboard — раньше "Последняя активность", "Прогресс
по разделам" и очки на Dashboard.tsx были захардкожены на фронтенде, а
/gamification/progress, который фронтенд уже пытался дёргать, не
существовал вовсе (см. app/services/student_dashboard.py).
"""
from datetime import datetime, timedelta

import pytest

from app.models import (
    Attempt, ExamTask, GameScenario, MasteryState, Skill, Task,
    UserGameProgress, UserProgress,
)
from app.services import game_catalog, student_dashboard


def _student_header(user):
    from app.auth import create_access_token

    token = create_access_token({"sub": user.email})
    return {"Authorization": f"Bearer {token}"}


def _make_skill(db, subject, code="derivatives"):
    skill = Skill(subject_id=subject.id, name="Производные", code=code)
    db.add(skill)
    db.commit()
    db.refresh(skill)
    return skill


def test_dashboard_is_empty_for_new_user(client, user):
    response = client.get("/gamification/dashboard", headers=_student_header(user))

    assert response.status_code == 200
    body = response.json()
    assert body["activity"] == {
        "total_attempts": 0, "accuracy_pct": 0, "streak_days": 0,
        "total_time_minutes": 0, "total_points": 0,
        "games_played": 0, "game_levels_done": 0, "game_stars": 0,
    }
    assert body["recent_activity"] == []
    assert body["topics_progress"] == []
    assert body["games_progress"] == []


def test_dashboard_reflects_real_attempts_and_points(client, db, user, subject):
    skill = _make_skill(db, subject)
    task = Task(title="Найти производную", subject=subject.code, subject_id=subject.id, skill_id=skill.id, status="published")
    db.add(task)
    db.commit()
    db.refresh(task)

    db.add(Attempt(user_id=user.id, content_type="task", content_id=task.id, skill_id=skill.id, is_correct=True, time_spent_ms=30000))
    db.add(Attempt(user_id=user.id, content_type="task", content_id=task.id, skill_id=skill.id, is_correct=False, time_spent_ms=60000))
    db.add(UserProgress(user_id=user.id, total_points=15, completed_locations="[]", unlocked_achievements="[]"))
    db.commit()

    response = client.get("/gamification/dashboard", headers=_student_header(user))
    assert response.status_code == 200
    body = response.json()

    assert body["activity"]["total_attempts"] == 2
    assert body["activity"]["accuracy_pct"] == 50
    assert body["activity"]["total_points"] == 15
    assert body["activity"]["total_time_minutes"] == round(90000 / 60000)

    assert len(body["recent_activity"]) == 2
    assert body["recent_activity"][0]["title"] == "Найти производную"
    assert body["recent_activity"][0]["topic"] == "Производные"
    assert body["recent_activity"][0]["kind"] == "task"


# R4: MathLab — один template_key на несколько режимов (derivatives/
# integrals/limits) — без учёта mode вся игровая активность выглядела бы
# одинаково "Игра: MathLab" независимо от того, в каком режиме играли.
def test_dashboard_takes_game_titles_from_catalog(client, db, user):
    scenario = GameScenario(
        template_key="mathlab", status="published",
        config={"template_key": "mathlab", "mode": "limits", "difficulty": 3, "tasks": []},
    )
    db.add(scenario)
    db.commit()
    db.refresh(scenario)

    db.add(Attempt(user_id=user.id, content_type="game", content_id=scenario.id, is_correct=True, source="game"))
    db.commit()

    response = client.get("/gamification/dashboard", headers=_student_header(user))
    assert response.status_code == 200
    item = response.json()["recent_activity"][0]
    # Название и иконка приходят из каталога, а не из словаря в сервисе:
    # свой список уже расходился с каталогом и показывал сырые внутренние
    # имена вроде «Игра: DerivFall».
    assert item["title"] == game_catalog.title_of("limits-approach")
    assert item["kind"] == "game"
    assert item["topic"] == "Математический анализ"
    assert item["icon"] == "🔎"


# Параметризовано по ВСЕМ известным mode — раньше "series" отсутствовал в
# словаре названий (нашлось только живым E2E, не тестами: старый тест
# проверял только mode=limits) и молча падал обратно на "Игра: MathLab".
# Список здесь обязан обновляться при добавлении нового режима.
@pytest.mark.parametrize("mode,expected_title", [
    ("derivatives", "Математическая лаборатория: производные"),
    ("integrals", "Математическая лаборатория: интегралы"),
    ("limits", game_catalog.title_of("limits-approach")),
    ("series", game_catalog.title_of("series-filling")),
    ("slopefield", game_catalog.title_of("slope-field")),
])
def test_dashboard_every_known_mathlab_mode_has_a_title(client, db, user, mode, expected_title):
    scenario = GameScenario(
        template_key="mathlab", status="published",
        config={"template_key": "mathlab", "mode": mode, "difficulty": 3, "tasks": []},
    )
    db.add(scenario)
    db.commit()
    db.refresh(scenario)

    db.add(Attempt(user_id=user.id, content_type="game", content_id=scenario.id, is_correct=True, source="game"))
    db.commit()

    response = client.get("/gamification/dashboard", headers=_student_header(user))
    assert response.status_code == 200
    assert response.json()["recent_activity"][0]["title"] == expected_title


def test_dashboard_topics_progress_reflects_mastery_level(client, db, user, subject):
    skill = _make_skill(db, subject)
    db.add(MasteryState(user_id=user.id, skill_id=skill.id, level="advanced", confidence=90, sample_size=10))
    db.add(Attempt(user_id=user.id, content_type="task", content_id=1, skill_id=skill.id, is_correct=True))
    db.add(Attempt(user_id=user.id, content_type="task", content_id=1, skill_id=skill.id, is_correct=True))
    db.commit()

    response = client.get("/gamification/dashboard", headers=_student_header(user))
    assert response.status_code == 200
    topics = response.json()["topics_progress"]

    assert len(topics) == 1
    assert topics[0]["skill_name"] == "Производные"
    assert topics[0]["level"] == "advanced"
    assert topics[0]["progress_pct"] == 100
    assert topics[0]["done"] == 2


# — Игры с внутренним маршрутом: их прогресс лежит в user_game_progress, а не
#   в attempts, и до этого дашборд не показывал их вообще —

def test_dashboard_counts_internal_game_progress(client, db, user):
    now = datetime.utcnow()
    db.add(UserGameProgress(user_id=user.id, game_id="brake_line", level_id="bl-1",
                            best_stars=3, best_metric=0, completed_at=now))
    db.add(UserGameProgress(user_id=user.id, game_id="brake_line", level_id="bl-2",
                            best_stars=2, best_metric=1, completed_at=now))
    db.add(UserGameProgress(user_id=user.id, game_id="eigen_arrow", level_id="ea-1",
                            best_stars=3, best_metric=0, completed_at=now))
    db.commit()

    body = client.get("/gamification/dashboard", headers=_student_header(user)).json()

    assert body["activity"]["games_played"] == 2      # brake_line + eigen_arrow
    assert body["activity"]["game_levels_done"] == 3
    assert body["activity"]["game_stars"] == 8


def test_dashboard_shows_game_levels_in_recent_activity_with_stars(client, db, user):
    db.add(UserGameProgress(user_id=user.id, game_id="brake_line", level_id="bl-1",
                            best_stars=3, best_metric=0, completed_at=datetime.utcnow()))
    db.commit()

    item = client.get("/gamification/dashboard", headers=_student_header(user)).json()["recent_activity"][0]

    assert item["title"] == game_catalog.title_of("brake_line")
    assert item["kind"] == "game"
    assert item["stars"] == 3
    # У игрового уровня нет «верно/неверно»: раньше такая строка показывалась
    # как «Верно», что не значило ничего.
    assert item["is_correct"] is None


def test_dashboard_games_progress_grouped_by_catalog_category(client, db, user):
    now = datetime.utcnow()
    db.add(UserGameProgress(user_id=user.id, game_id="eigen_arrow", level_id="ea-1",
                            best_stars=3, best_metric=0, completed_at=now))
    db.add(UserGameProgress(user_id=user.id, game_id="gauss_jordan", level_id="gj-1",
                            best_stars=2, best_metric=1, completed_at=now))
    db.add(UserGameProgress(user_id=user.id, game_id="balance-scales", level_id="bs-1",
                            best_stars=1, best_metric=2, completed_at=now))
    db.commit()

    progress = client.get("/gamification/dashboard", headers=_student_header(user)).json()["games_progress"]
    by_category = {p["category"]: p for p in progress}

    assert by_category["Линейная алгебра"]["games"] == 2
    assert by_category["Линейная алгебра"]["stars"] == 5
    assert by_category["Линейная алгебра"]["max_stars"] == 6   # два уровня по 3★
    assert by_category["Школьная программа"]["stars"] == 1


def test_dashboard_ignores_game_ids_missing_from_catalog(client, db, user):
    """Игру убрали из каталога — в отчёт не должен просачиваться сырой id."""
    db.add(UserGameProgress(user_id=user.id, game_id="brake_line", level_id="bl-1",
                            best_stars=3, best_metric=0, completed_at=datetime.utcnow()))
    db.add(UserGameProgress(user_id=user.id, game_id="давно-удалённая-игра", level_id="x-1",
                            best_stars=3, best_metric=0, completed_at=datetime.utcnow()))
    db.commit()

    body = client.get("/gamification/dashboard", headers=_student_header(user)).json()

    categories = [p["category"] for p in body["games_progress"]]
    assert categories == ["Математический анализ"]           # только известная игра
    titles = [i["title"] for i in body["recent_activity"]]
    assert "давно-удалённая-игра" not in titles


# — Тренажёр экзамена: попытки пишутся в тот же attempts с content_type="exam",
#   но не резолвились и показывались безымянным «Заданием» —

def test_dashboard_names_exam_attempts(client, db, user):
    exam_task = ExamTask(exam="ege", task_number=6, topic="Производные",
                         statement="Найдите точку минимума", answer="2")
    db.add(exam_task)
    db.commit()
    db.refresh(exam_task)

    db.add(Attempt(user_id=user.id, content_type="exam", content_id=exam_task.id, is_correct=False))
    db.commit()

    item = client.get("/gamification/dashboard", headers=_student_header(user)).json()["recent_activity"][0]

    assert item["title"] == "ЕГЭ, задание 6"
    assert item["topic"] == "Производные"
    assert item["kind"] == "exam"


def test_streak_days_counts_consecutive_days_only(client, db, user):
    today = datetime.utcnow()
    db.add(Attempt(user_id=user.id, content_type="task", content_id=1, is_correct=True, created_at=today))
    db.add(Attempt(user_id=user.id, content_type="task", content_id=1, is_correct=True, created_at=today - timedelta(days=1)))
    db.add(Attempt(user_id=user.id, content_type="task", content_id=1, is_correct=True, created_at=today - timedelta(days=2)))
    # Разрыв на days=3 — активность до этого не должна учитываться в стрике.
    db.add(Attempt(user_id=user.id, content_type="task", content_id=1, is_correct=True, created_at=today - timedelta(days=5)))
    db.commit()

    assert student_dashboard._calc_streak_days(db, user.id) == 3


def test_streak_is_zero_if_no_activity_today_or_yesterday(client, db, user):
    old = datetime.utcnow() - timedelta(days=5)
    db.add(Attempt(user_id=user.id, content_type="task", content_id=1, is_correct=True, created_at=old))
    db.commit()

    assert student_dashboard._calc_streak_days(db, user.id) == 0
