"""
Рейтинг и лидерборды по уже копящемуся прогрессу (user_game_progress). Новой
таблицы не заводим: рейтинг = сумма лучших звёзд игрока по уровням (в обеих
играх 3★ = идеальное прохождение). Сводный лидерборд — по всем играм, частный
— по одной game_id. Ничьи разрешаем по числу пройденных уровней, затем по id
(детерминированно).
"""
from typing import Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import User, UserGameProgress


def compute_leaderboard(
        db: Session,
        game_id: Optional[str] = None,
        limit: int = 20,
        current_user_id: Optional[int] = None,
) -> dict:
    # Суммирование делает БАЗА, а не Python. Раньше здесь стоял query.all(),
    # то есть на каждый показ рейтинга вся таблица user_game_progress
    # приезжала в память построчно: у одного игрока это десятки строк
    # (25 игр * уровни), у тысячи игроков — десятки тысяч строк на запрос.
    # GROUP BY возвращает по одной строке на игрока независимо от числа игр.
    #
    # Сортировку оставляем в Python: полный список игроков всё равно нужен —
    # без него не найти позицию текущего, если он не попал в топ.
    agg = db.query(
        UserGameProgress.user_id.label("user_id"),
        func.sum(UserGameProgress.best_stars).label("stars"),
        func.count(UserGameProgress.id).label("levels"),
    )
    if game_id is not None:
        agg = agg.filter(UserGameProgress.game_id == game_id)
    rows = agg.group_by(UserGameProgress.user_id).all()

    stars = {r.user_id: int(r.stars or 0) for r in rows}
    levels = {r.user_id: int(r.levels or 0) for r in rows}

    usernames = {}
    if stars:
        usernames = {
            u.id: u.username
            for u in db.query(User.id, User.username).filter(User.id.in_(stars.keys()))
        }

    # По убыванию звёзд, затем числа уровней; id — тайбрейк для стабильности.
    order = sorted(stars.keys(), key=lambda uid: (-stars[uid], -levels[uid], uid))
    ranked = [
        {
            "rank": i + 1,
            "user_id": uid,
            "username": usernames.get(uid, "—"),
            "stars": stars[uid],
            "levels_completed": levels[uid],
        }
        for i, uid in enumerate(order)
    ]

    me = None
    if current_user_id is not None:
        me = next((e for e in ranked if e["user_id"] == current_user_id), None)

    return {"game_id": game_id, "entries": ranked[:limit], "me": me}
