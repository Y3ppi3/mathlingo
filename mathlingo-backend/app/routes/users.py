import logging
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session
from typing import Optional
from app.appearance import AppearanceIn
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_db
from app.models import User, UserRole
from app.schemas import UserLogin, UserCreate, UserLevelUpdate
from app.auth import (
    USER_COOKIE, create_access_token, get_current_user, hash_password, revoke_token,
    verify_and_update,
)
from app.config import auth_cookie_kwargs, COOKIE_SECURE, COOKIE_SAMESITE
from app.services import cache, rate_limit

router = APIRouter()
security_log = logging.getLogger("mathlingo.security")

# Обычная сессия — 1 день. "Запомнить меня" продлевает и cookie, и сам JWT
# до 30 дней: срок жизни токена и куки всегда совпадают.
DEFAULT_SESSION_SECONDS = 86400
REMEMBER_ME_SECONDS = 60 * 60 * 24 * 30


def _set_session_cookie(response: Response, user: User, max_age: int) -> None:
    access_token = create_access_token({"sub": user.email}, expires_delta=timedelta(seconds=max_age))
    response.set_cookie(key=USER_COOKIE, value=access_token, max_age=max_age, **auth_cookie_kwargs())


@router.post("/login/")
def login_user(user: UserLogin, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = rate_limit.client_ip(request)
    rate_limit.check(request, [
        (rate_limit.LOGIN_PER_ACCOUNT, user.email),
        (rate_limit.LOGIN_PER_IP, ip),
    ])

    db_user = db.query(User).filter(User.email == user.email).first()
    ok, new_hash = verify_and_update(user.password, db_user.hashed_password if db_user else None)
    if not ok:
        security_log.info("login_failed kind=user ip=%r", ip)
        # Одинаковый ответ для "нет такого email" и "неверный пароль".
        raise HTTPException(status_code=400, detail="Неверный email или пароль")
    if new_hash:
        # Прозрачная миграция старого bcrypt-хеша на Argon2id.
        db_user.hashed_password = new_hash
        db.commit()

    rate_limit.reset(rate_limit.LOGIN_PER_ACCOUNT, user.email)
    max_age = REMEMBER_ME_SECONDS if user.remember_me else DEFAULT_SESSION_SECONDS
    _set_session_cookie(response, db_user, max_age)
    security_log.info("login_succeeded kind=user user_id=%s", db_user.id)
    return {"message": "Успешный вход"}


@router.post("/register/")
def register_user(user: UserCreate, request: Request, response: Response, db: Session = Depends(get_db)):
    from app.services import feature_flags
    if not feature_flags.is_enabled(db, "registration"):
        raise HTTPException(status_code=403, detail={"code": "registration_closed",
                                                     "message": "Регистрация временно закрыта"})
    rate_limit.check(request, [(rate_limit.REGISTER_PER_IP, rate_limit.client_ip(request))])

    # Пока флаг выключен, роль преподавателя не выдаётся — и регистрация не
    # превращается молча в ученическую.
    if user.role == "teacher" and not feature_flags.is_enabled(db, "teacher_accounts"):
        raise HTTPException(status_code=403, detail={"code": "teacher_registration_closed",
                                                     "message": "Регистрация преподавателей пока закрыта"})

    existing_user = db.query(User).filter(User.email == user.email).first()
    if existing_user:
        # Раскрывает факт регистрации email. Осознанный компромисс: без
        # подтверждения почты иначе нельзя объяснить пользователю отказ;
        # перебор ограничен rate-limit по IP (см. SECURITY_AUDIT.md, SEC-012).
        raise HTTPException(status_code=400, detail="Email уже используется")
    if db.query(User).filter(User.username == user.username).first():
        raise HTTPException(status_code=400, detail="Имя пользователя уже занято")

    new_user = User(
        username=user.username,
        email=user.email,
        hashed_password=hash_password(user.password),
        is_active=True,
        created_at=datetime.utcnow()
    )
    db.add(new_user)
    if user.role != "student":
        db.flush()
        db.add(UserRole(user_id=new_user.id, role=user.role))
    db.commit()
    db.refresh(new_user)

    _set_session_cookie(response, new_user, DEFAULT_SESSION_SECONDS)
    return {"message": "Регистрация успешна"}


@router.post("/logout/")
def logout_user(request: Request, response: Response):
    # Токен отзывается на сервере: копия куки после выхода больше не работает.
    token = request.cookies.get(USER_COOKIE)
    if token:
        revoke_token(token)
        cache.delete(f"csrf:{token}")
    # Атрибуты должны совпадать с set_cookie, иначе браузер не сматчит куку
    # для удаления.
    response.delete_cookie(
        key=USER_COOKIE,
        path="/",
        secure=COOKIE_SECURE,
        samesite=COOKIE_SAMESITE,
        httponly=True,
    )
    return {"message": "Вы вышли из системы"}

@router.get("/me")
def get_current_user_info(user: User = Depends(get_current_user)):
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "avatarId": user.avatar_id,
        "level": user.level,
        "locale": user.locale,
        "mascot": _mascot_payload(user),
        "appearance": user.appearance,
    }


def _mascot_payload(user: User) -> dict:
    return {
        "palette": user.mascot_palette,
        "style": user.mascot_style,
        "animations": user.mascot_animations,
    }


@router.put("/me/level")
def set_my_level(
        data: UserLevelUpdate,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
):
    """Ученик сам выбирает учебный уровень (school|student|advanced) или сбрасывает
    его (null). Уровень задаёт, какие игры показываются в каталоге."""
    if data.level is not None and data.level not in User.LEVELS:
        raise HTTPException(status_code=400, detail="Недопустимый учебный уровень")
    user.level = data.level
    db.commit()
    db.refresh(user)
    return {"level": user.level}


class UserLocaleUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    locale: Optional[str] = Field(default=None, max_length=16)  # None — сброс


@router.put("/me/locale")
def set_my_locale(
        data: UserLocaleUpdate,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
):
    """Язык интерфейса ученика. Меняет только это поле — остальной профиль не
    трогается, поэтому смена языка не может затереть имя или аватар."""
    if data.locale is not None and data.locale not in User.LOCALES:
        raise HTTPException(status_code=400, detail="Неподдерживаемый язык интерфейса")
    user.locale = data.locale
    db.commit()
    db.refresh(user)
    return {"locale": user.locale}


@router.put("/me/appearance")
def set_my_appearance(
        data: AppearanceIn,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
):
    """Оформление интерфейса ученика. Меняет только это поле."""
    user.appearance = data.model_dump()
    db.commit()
    return {"appearance": user.appearance}


@router.delete("/me/appearance")
def clear_my_appearance(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Вернуть «не выбиралось» (NULL): снова действуют настройки устройства."""
    user.appearance = None
    db.commit()
    return {"appearance": None}


class UserProfileUpdate(BaseModel):
    # Явный список изменяемых полей; лишние поля (email, is_active, ...)
    # отклоняются, а не игнорируются молча.
    model_config = ConfigDict(extra="forbid")

    username: Optional[str] = Field(default=None, min_length=2, max_length=50, pattern=r"^[^\x00-\x1f<>]+$")
    avatarId: Optional[int] = None


@router.put("/me/update")
def update_user_profile(
        data: UserProfileUpdate,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db)
):
    """Обновление данных профиля пользователя"""
    changes_made = False


    # Проверка и обновление имени пользователя (только если оно указано в запросе)
    if hasattr(data, 'username') and data.username is not None:
        if data.username != user.username:
            existing_user = db.query(User).filter(User.username == data.username).first()
            if existing_user:
                raise HTTPException(status_code=400, detail="Имя пользователя уже занято")

            user.username = data.username
            changes_made = True

    # Обновление аватарки - только если поле явно присутствует в запросе
    if 'avatarId' in data.model_fields_set:
        avatar_changed = False

        if data.avatarId is not None:
            # Проверка валидности ID аватарки
            if data.avatarId > 0 and data.avatarId <= 29:
                if user.avatar_id != data.avatarId:
                    user.avatar_id = data.avatarId
                    avatar_changed = True
            else:
                raise HTTPException(status_code=400, detail="Недопустимый ID аватарки")
        else:
            # Если avatarId равен None и у пользователя есть аватарка, удаляем ее
            if user.avatar_id is not None:
                user.avatar_id = None
                avatar_changed = True

        changes_made = changes_made or avatar_changed

    # Если изменения были внесены, сохраняем их
    if changes_made:
        db.commit()
        db.refresh(user)


    # Возвращаем обновленные данные в формате, совместимом с /api/me
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "avatarId": user.avatar_id,
        "message": "Профиль успешно обновлен" if changes_made else "Нет изменений для сохранения"
    }

class UserMascotUpdate(BaseModel):
    """Полная замена настроек Чубзика. null в поле — значение по умолчанию."""
    model_config = ConfigDict(extra="forbid")

    palette: Optional[str] = Field(default=None, max_length=24)
    style: Optional[str] = Field(default=None, max_length=24)
    animations: Optional[bool] = None


@router.put("/me/mascot")
def set_my_mascot(
        data: UserMascotUpdate,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
):
    """Внешний вид Чубзика ученика: палитра, стиль и анимации. Только id из
    закрытых списков — произвольные строки (и тем более SVG) не принимаются."""
    if data.palette is not None and data.palette not in User.MASCOT_PALETTES:
        raise HTTPException(status_code=400, detail="Неизвестная палитра Чубзика")
    if data.style is not None and data.style not in User.MASCOT_STYLES:
        raise HTTPException(status_code=400, detail="Неизвестный стиль Чубзика")
    user.mascot_palette = data.palette
    user.mascot_style = data.style
    user.mascot_animations = data.animations
    db.commit()
    db.refresh(user)
    return _mascot_payload(user)
