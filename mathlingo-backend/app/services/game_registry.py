"""
Реестр игр: каталог из кода (game_catalog.py — ЧТО существует и как
запускается) плюс решения администратора о доступности (game_settings).

Каталог описывает исполняемые движки; таблица хранит только отклонения
(«снята с публикации»). Отсутствие строки = игра опубликована — поэтому
новая игра из релиза доступна сразу, без ручной настройки.
"""
from typing import Optional

from sqlalchemy.orm import Session

from app.models import GameSetting
from app.services import game_catalog

# Сценарные игры: шаблон и режим, из которых игра берёт задания.
SCENARIO_GAMES = {
    "deriv-fall": ("derivfall", None),
    "integral-builder": ("integralbuilder", None),
    "limits-approach": ("mathlab", "limits"),
    "series-filling": ("mathlab", "series"),
    "slope-field": ("mathlab", "slopefield"),
}


def game_for_template(template_key: str, mode: Optional[str]) -> Optional[str]:
    for game_id, (tk, m) in SCENARIO_GAMES.items():
        if tk == template_key and m == mode:
            return game_id
    return None


def archived_ids(db: Session) -> set[str]:
    rows = db.query(GameSetting.game_id).filter(GameSetting.status == "archived").all()
    return {r[0] for r in rows}


def is_available(db: Session, game_id: str) -> bool:
    """Игра есть в каталоге и не снята с публикации."""
    if game_catalog.entry_of(game_id) is None:
        return False
    row = db.query(GameSetting).filter(GameSetting.game_id == game_id).first()
    return row is None or row.status != "archived"


def published_catalog(db: Session) -> list[dict]:
    """Каталог для ученика: без снятых с публикации игр."""
    hidden = archived_ids(db)
    return [g for g in game_catalog.get_catalog() if g["id"] not in hidden]
