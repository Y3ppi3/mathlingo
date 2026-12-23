"""
Флаги функций (docs/FEATURE_FLAGS.md).

* Список флагов фиксирован в коде (REGISTRY); администратор меняет только
  значение и аудиторию. Флагов для механизмов безопасности (CSRF, авторизация,
  лимиты, шифрование) нет по построению.
* Проверка — на сервере (is_enabled в эндпоинтах). Скрытая кнопка доступа не
  ограничивает.
* Нет связи с БД / ошибка чтения → значение по умолчанию из REGISTRY
  (безопасное: экспериментальное выключено, рабочее включено).
* Уровни: глобально; роль сотрудника; учебная группа; конкретный ученик.
  «Тестировщики» — учебная группа, указанная в rules.groups.
"""
from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

from fastapi import Request as _Request
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class FlagDef:
    key: str
    label: str
    default: bool
    audience: str  # students | staff | all
    critical: bool = False  # изменение требует подтверждения и причины
    description: str = ""
    # False — флаг зарезервирован, код его пока не проверяет (честно показываем в админке).
    wired: bool = True


REGISTRY: Dict[str, FlagDef] = {f.key: f for f in [
    FlagDef("ai_assistant", "AI-помощник (Чубзик)", False, "students",
            description="AI-пояснения к подсказкам. Без флага — только встроенные подсказки."),
    FlagDef("ai_lessons", "ИИ-Чубзик в занятиях", False, "students",
            description="Подсказка и разбор ошибки в практике по темам. Нужны маршруты «Подсказки Чубзика» и "
                        "«Разбор ошибки», режим помощника hybrid или ai и миграция b0c1d2e3f4a5."),
    FlagDef("ai_content", "AI-генерация контента", True, "staff",
            description="Content Studio. Нужны также настроенные маршруты AI."),
    FlagDef("ai_playground", "AI Playground", True, "staff"),
    FlagDef("experimental_games", "Экспериментальные игры", False, "students", wired=False),
    FlagDef("adaptive_learning", "Адаптивные рекомендации", False, "students",
            description="Учебный пилот на дашборде (пределы, производные, ряды): диагностика, практика, повторная проверка. "
                        "Порядок фиксированный, персональных рекомендаций нет."),
    FlagDef("teacher_accounts", "Кабинеты преподавателей и вузов", False, "all",
            description="Роли преподавателя и представителя вуза, свои группы, приглашения по ссылке. "
                        "Нужна миграция c5e6f7a8b9d0."),
    FlagDef("onboarding", "Онбординг и учебный план", False, "students",
            description="Вопросы о цели, диагностика и план первой недели для ученика. "
                        "Нужна миграция d6f7a8b9c0e1."),
    FlagDef("tariffs", "Тарифы и платный доступ", False, "all",
            description="Страница тарифов; Чубзик и функции преподавателя — только с подпиской. Сначала выдайте "
                        "доступ (раздел «Тарифы»). Нужна миграция c1d2e3f4a5b6."),
    FlagDef("tutors", "Репетиторы", True, "all"),
    FlagDef("leaderboard", "Рейтинг", True, "students"),
    FlagDef("registration", "Регистрация новых учеников", True, "all", critical=True),
    FlagDef("experimental_sections", "Экспериментальные разделы", False, "all", wired=False),
    FlagDef("maintenance_mode", "Режим обслуживания", False, "all", critical=True,
            description="Ученический API отвечает 503. Админка, вход сотрудников и проверки здоровья работают."),
]}

# Кэш на процесс: (enabled, rules) по ключу, обновляется раз в TTL секунд.
_TTL = 10.0
_cache: Dict[str, Tuple[float, Optional[Tuple[bool, dict]]]] = {}
_lock = threading.Lock()


def invalidate() -> None:
    with _lock:
        _cache.clear()


def _load(db: Session, key: str) -> Optional[Tuple[bool, dict]]:
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < _TTL:
            return hit[1]
    from app.models import FeatureFlag
    try:
        row = db.get(FeatureFlag, key)
        value = (bool(row.enabled), dict(row.rules or {})) if row else None
    except Exception:  # БД недоступна — безопасное значение по умолчанию
        logger.warning("feature_flag_read_failed key=%s", key)
        try:
            db.rollback()
        except Exception:
            pass
        return None
    with _lock:
        _cache[key] = (now, value)
    return value


def _user_group_id(db: Session, user_id: int) -> Optional[int]:
    from app.models import StudentGroupMember
    try:
        row = db.query(StudentGroupMember.group_id).filter_by(user_id=user_id).first()
        return row[0] if row else None
    except Exception:
        return None


def is_enabled(db: Session, key: str, *, user=None, admin=None) -> bool:
    d = REGISTRY[key]
    state = _load(db, key)
    if state is None:
        return d.default
    enabled, rules = state
    if enabled:
        return True
    if admin is not None and admin.role in (rules.get("roles") or []):
        return True
    if user is not None:
        if user.id in (rules.get("users") or []):
            return True
        groups = rules.get("groups") or []
        if groups and _user_group_id(db, user.id) in groups:
            return True
    return False


def snapshot(db: Session) -> Dict[str, dict]:
    out = {}
    for key, d in REGISTRY.items():
        state = _load(db, key)
        out[key] = {"key": key, "label": d.label, "default": d.default, "audience": d.audience,
                    "critical": d.critical, "description": d.description, "wired": d.wired,
                    "enabled": d.default if state is None else state[0],
                    "rules": {} if state is None else state[1], "overridden": state is not None}
    return out


def require_any_feature(*keys: str):
    """Маршрут открыт, если включена хотя бы одна из функций (проверка как в require_feature)."""
    from fastapi import Depends, HTTPException

    from app.database import get_db

    checks = [require_feature(key) for key in keys]

    def dependency(request: _Request, db: Session = Depends(get_db)) -> None:
        error = None
        for check in checks:
            try:
                return check(request, db)
            except HTTPException as e:
                error = error or e
        raise error

    return dependency


def require_feature(key: str):
    """Зависимость FastAPI: 404 с кодом feature_disabled, если функция выключена для
    этого запроса. Тот же порядок, что в is_enabled: глобально включена → да; иначе —
    адресное включение по роли сотрудника, по ученику или по его группе (если запрос
    авторизован). Ошибка авторизации здесь не возвращается — её вернёт сам маршрут."""
    from fastapi import Depends, HTTPException

    from app.database import get_db

    def dependency(request: _Request, db: Session = Depends(get_db)) -> None:
        if is_enabled(db, key):
            return
        from app.auth import get_admin_current_user_optional, get_current_user
        admin = get_admin_current_user_optional(request, db)
        user = None
        if admin is None:
            try:
                user = get_current_user(request, db)
            except HTTPException:
                user = None
        if not is_enabled(db, key, user=user, admin=admin):
            raise HTTPException(status_code=404, detail={"code": "feature_disabled", "feature": key})

    return dependency


# Пути, которые работают и в режиме обслуживания: админка, вход сотрудников,
# проверки здоровья, публичный статус и статика фронтенда.
MAINTENANCE_ALLOWED_PREFIXES = ("/admin", "/healthz", "/readyz", "/api/public/status", "/assets", "/static")


def make_maintenance_middleware(session_scope):
    """session_scope() — контекстный менеджер с сессией БД (main.py учитывает подмену get_db в тестах)."""
    from fastapi.responses import JSONResponse

    async def maintenance(request, call_next):
        path = request.url.path
        if path.startswith("/api") and not path.startswith(MAINTENANCE_ALLOWED_PREFIXES):
            try:
                with session_scope() as db:
                    on = is_enabled(db, "maintenance_mode")
            except Exception:
                on = False  # недоступная БД — не повод закрывать сайт флагом
            if on:
                return JSONResponse({"detail": "Идут технические работы", "code": "maintenance"},
                                    status_code=503, headers={"Retry-After": "300"})
        return await call_next(request)

    return maintenance
