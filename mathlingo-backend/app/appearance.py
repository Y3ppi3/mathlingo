"""
Настройки оформления интерфейса (docs/APPEARANCE.md). Те же списки, что
src/appearance/registry.ts. Принимаются только значения из списков — ни
произвольного цвета, ни CSS. NULL в базе — «не выбирались» (по умолчанию).
"""
from typing import Literal

from pydantic import BaseModel, ConfigDict


class AppearanceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scheme: Literal["light", "dark", "system"] = "system"
    style: Literal["classic", "glass", "soft", "minimal"] = "classic"
    accent: Literal["indigo", "violet", "teal", "rose"] = "indigo"
    motion: Literal["system", "reduced"] = "system"
    transparency: Literal["system", "reduced"] = "system"
