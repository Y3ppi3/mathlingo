"""
Встроенные сценарии сценарных игр — контент по умолчанию.

Пять игр каталога (deriv-fall, integral-builder, limits-approach,
series-filling, slope-field) берут задания из опубликованного GameScenario.
Раньше без опубликованного сценария игра отвечала 404 и была мертва: у трёх
из пяти режимов (limits/series/slopefield) сценариев не создавала даже
миграция, так что на свежем развёртывании они не работали никогда.

Правило теперь такое (docs/LEARNING_ARCHITECTURE.md):
  1. есть опубликованный сценарий в окне доступности — играем в него
     (самый свежий по published_at, как и раньше);
  2. нет — используем встроенный (строка с builtin_key, создаётся при первой
     нужде из builtin_game_content.json);
  3. встроенный сценарий администратор архивировал — это явное решение:
     игра недоступна, подмены нет.

Контент проверяется схемой шаблона при импорте модуля (битый JSON роняет
старт и тесты, а не ученика) и численно — в
mathlingo-frontend/src/games/builtinContent.test.ts.
"""
import json
from datetime import datetime
from pathlib import Path
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import GameScenario
from app.services import game_config

_CONTENT_PATH = Path(__file__).with_name("builtin_game_content.json")


def _load() -> dict[str, dict]:
    raw = json.loads(_CONTENT_PATH.read_text(encoding="utf-8"))
    out: dict[str, dict] = {}
    for key, config in raw.items():
        if key.startswith("_"):
            continue
        template_key = key.split(":", 1)[0]
        out[key] = game_config.validate_config(template_key, config)
    return out


BUILTIN_CONFIGS: dict[str, dict] = _load()

# id игры каталога -> ключ встроенного сценария.
GAME_TO_BUILTIN = {
    "deriv-fall": "derivfall",
    "integral-builder": "integralbuilder",
    "limits-approach": "mathlab:limits",
    "series-filling": "mathlab:series",
    "slope-field": "mathlab:slopefield",
}


def key_for(template_key: str, mode: Optional[str]) -> Optional[str]:
    key = f"{template_key}:{mode}" if mode else template_key
    return key if key in BUILTIN_CONFIGS else None


def ensure(db: Session, key: str) -> GameScenario:
    """Строка встроенного сценария; создаётся опубликованной, если её ещё нет.
    Существующую строку не трогает: её статус — решение администратора."""
    row = db.query(GameScenario).filter(GameScenario.builtin_key == key).first()
    if row is not None:
        return row
    template_key = key.split(":", 1)[0]
    now = datetime.utcnow()
    row = GameScenario(
        template_key=template_key,
        config=BUILTIN_CONFIGS[key],
        status="published",
        builtin_key=key,
        created_by_admin_id=None,
        published_at=now,
        created_at=now,
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        # Параллельный запрос успел создать ту же строку (builtin_key уникален).
        db.rollback()
        row = db.query(GameScenario).filter(GameScenario.builtin_key == key).one()
    db.refresh(row)
    return row
