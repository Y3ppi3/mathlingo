"""
Настройки шлюза в БД (ai_settings) с безопасными значениями по умолчанию.
Ключи и допустимые значения фиксированы здесь: администратор меняет числа,
но не может включить то, чего нет в схеме.
"""
from __future__ import annotations

import copy
from datetime import datetime
from typing import Any, Dict

from sqlalchemy.orm import Session

PURPOSES: Dict[str, str] = {
    "hint": "Подсказки Чубзика",
    "explanation": "Объяснение решения",
    "error_analysis": "Разбор ошибки",
    "exercise_generation": "Генерация упражнений",
    "game_scenario": "Сценарии игр",
    "learning_map": "Учебные карты",
    "content_review": "Проверка контента",
    "translation": "Перевод",
    "admin_tools": "Инструменты администратора",
}
# Назначения, в которых запрос идёт от ученика (личные лимиты, без PII).
STUDENT_PURPOSES = {"hint", "explanation", "error_analysis"}

ASSISTANT_MODES = ("deterministic", "hybrid", "ai", "off")

DEFAULTS: Dict[str, Dict[str, Any]] = {
    "limits": {
        "global_daily_requests": 2000,
        "global_monthly_requests": 40000,
        "global_daily_cost": None,      # в валюте ниже; None — без лимита по деньгам
        "global_monthly_cost": None,
        "currency": "USD",
        "per_user_daily_requests": 30,  # ученик
        "per_admin_daily_requests": 300,
        "per_purpose_daily_requests": {},
        "max_input_chars": 12000,
        "max_output_tokens": 2000,
        "max_concurrency": 4,           # одновременных запросов на процесс
        "playground_max_models": 4,
    },
    # Чубзик: deterministic — только встроенные подсказки (по умолчанию);
    # hybrid — встроенная подсказка + пояснение модели; ai — модель, а
    # встроенная подсказка как запасной вариант; off — помощник выключен.
    "assistant": {"mode": "deterministic", "max_ai_hints_per_task": 3},
    "resilience": {
        "max_retries": 1,               # повторов на один шаг цепочки
        "backoff_base_s": 0.5,
        "backoff_max_s": 4.0,
        "breaker_failures": 3,          # ошибок подряд до размыкания
        "breaker_cooldown_s": 60,
        "max_chain": 4,                 # шагов fallback
        "total_deadline_s": 45,
    },
}

_BOUNDS = {
    "global_daily_requests": (0, 10_000_000), "global_monthly_requests": (0, 100_000_000),
    "per_user_daily_requests": (0, 10_000), "per_admin_daily_requests": (0, 100_000),
    "max_input_chars": (200, 200_000), "max_output_tokens": (16, 64_000), "max_concurrency": (1, 64),
    "playground_max_models": (1, 8), "max_retries": (0, 3), "backoff_base_s": (0.0, 10.0),
    "backoff_max_s": (0.0, 60.0), "breaker_failures": (1, 100), "breaker_cooldown_s": (5, 3600),
    "max_chain": (1, 6), "total_deadline_s": (5, 300), "max_ai_hints_per_task": (0, 10),
}


def get(db: Session, key: str) -> Dict[str, Any]:
    from app.models import AISetting
    base = copy.deepcopy(DEFAULTS[key])
    row = db.get(AISetting, key)
    if row and isinstance(row.value, dict):
        for k, v in row.value.items():
            if k in base:
                base[k] = v
    return base


def validate(key: str, patch: Dict[str, Any]) -> Dict[str, Any]:
    if key not in DEFAULTS:
        raise ValueError("Неизвестный раздел настроек")
    out: Dict[str, Any] = {}
    for k, v in patch.items():
        if k not in DEFAULTS[key]:
            raise ValueError(f"Неизвестная настройка {k}")
        if k == "mode":
            if v not in ASSISTANT_MODES:
                raise ValueError("Недопустимый режим помощника")
        elif k == "currency":
            if not (isinstance(v, str) and len(v) == 3 and v.isalpha()):
                raise ValueError("Валюта — трёхбуквенный код")
            v = v.upper()
        elif k in ("global_daily_cost", "global_monthly_cost"):
            if v is not None:
                v = float(v)
                if v < 0:
                    raise ValueError("Лимит не может быть отрицательным")
        elif k == "per_purpose_daily_requests":
            if not isinstance(v, dict) or any(p not in PURPOSES or not isinstance(n, int) or n < 0 for p, n in v.items()):
                raise ValueError("per_purpose_daily_requests: {назначение: число}")
        elif k in _BOUNDS:
            lo, hi = _BOUNDS[k]
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
                raise ValueError(f"{k}: допустимо от {lo} до {hi}")
        out[k] = v
    return out


def put(db: Session, key: str, patch: Dict[str, Any], admin_id: int | None) -> Dict[str, Any]:
    from app.models import AISetting
    clean = validate(key, patch)
    row = db.get(AISetting, key)
    value = dict(row.value) if row and isinstance(row.value, dict) else {}
    value.update(clean)
    if row is None:
        row = AISetting(key=key, value=value)
        db.add(row)
    row.value = value
    row.updated_by_admin_id = admin_id
    row.updated_at = datetime.utcnow()
    db.commit()
    return get(db, key)
