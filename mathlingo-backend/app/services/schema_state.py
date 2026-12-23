"""
Совместимость схемы БД с кодом (docs/AI_CONTENT_STUDIO.md, «Воркер и миграции»).

Сравнивает ревизию в таблице alembic_version с головной ревизией каталога
миграций, который лежит рядом с кодом. Только чтение: миграции здесь не
применяются — это делает тот, кто разворачивает (см. compose-файлы).

Итоги:
  ok          — ревизия БД совпадает с головой кода;
  behind      — БД отстаёт (ревизия известна коду): нужно `alembic upgrade head`;
  ahead       — в БД ревизия, которой нет в коде: код старее схемы;
  uninitialised — таблицы alembic_version нет: миграции не применялись.
Недоступность самой БД — исключение SQLAlchemy (OperationalError и т. п.):
решать, ждать ли, должен вызывающий.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import FrozenSet

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "alembic"


@lru_cache(maxsize=1)
def _script():
    from alembic.config import Config
    from alembic.script import ScriptDirectory
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    return ScriptDirectory.from_config(cfg)


def expected_heads() -> FrozenSet[str]:
    return frozenset(_script().get_heads())


def _known(rev: str) -> bool:
    try:
        return _script().get_revision(rev) is not None
    except Exception:
        return False


@dataclass(frozen=True)
class SchemaState:
    status: str                      # ok | behind | ahead | uninitialised
    current: FrozenSet[str] = field(default_factory=frozenset)
    expected: FrozenSet[str] = field(default_factory=frozenset)

    @property
    def ok(self) -> bool:
        return self.status == "ok"

    def describe(self) -> str:
        cur = ", ".join(sorted(self.current)) or "нет"
        exp = ", ".join(sorted(self.expected))
        if self.status == "ok":
            return f"схема БД актуальна ({cur})"
        if self.status == "behind":
            return (f"схема БД отстаёт от кода: в БД {cur}, код ожидает {exp}. "
                    f"Примените миграции: `alembic upgrade head` (в compose: "
                    f"`docker compose run --rm migrate` или `docker compose exec backend alembic upgrade head`)")
        if self.status == "uninitialised":
            return (f"в БД нет таблицы alembic_version — миграции не применялись; код ожидает {exp}. "
                    f"Выполните `alembic upgrade head`")
        return (f"в БД ревизия {cur}, неизвестная этой версии кода (ожидается {exp}): "
                f"код старее схемы — обновите образ/код воркера")


def check(engine: Engine) -> SchemaState:
    """Состояние схемы. Исключения подключения к БД пробрасываются."""
    exp = expected_heads()
    with engine.connect() as conn:
        if not inspect(conn).has_table("alembic_version"):
            return SchemaState("uninitialised", frozenset(), exp)
        cur = frozenset(r[0] for r in conn.execute(text("select version_num from alembic_version")))
    if cur == exp:
        return SchemaState("ok", cur, exp)
    if cur and all(_known(r) for r in cur):
        return SchemaState("behind", cur, exp)
    if not cur:
        return SchemaState("uninitialised", cur, exp)
    return SchemaState("ahead", cur, exp)
