
import hmac
from datetime import datetime
import logging
import os

from fastapi import Query, APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy import func
from sqlalchemy.orm import Session
from typing import List
from pydantic import BaseModel

from app.database import get_db
from app.models import (
    Admin, AuditLog, Diagnostic, Skill, Task, TutorProfile, User, Subject, AdventureMap,
)
from app.schemas import (
    AdminAccountResponse, AdminCreate, AdminResponse, AuditLogResponse,
    DiagnosticCreate, DiagnosticResponse, DiagnosticUpdate,
    UserBulkStatusUpdate, UserResponse, UserLevelUpdate, SubjectCreate, SubjectUpdate, SubjectResponse, AdminLogin)
from app.appearance import AppearanceIn
from app.auth import (
    assert_recent_auth,
    ADMIN_COOKIE, ADMIN_SESSION_SECONDS, create_admin_token, get_admin_current_user,
    get_admin_current_user_optional, hash_password, invalidate_all_sessions, require_role,
    revoke_token, verify_and_update,
)
from app.config import COOKIE_SAMESITE, COOKIE_SECURE, auth_cookie_kwargs
from app.routes._admin_rbac import CAN_MANAGE_CONTENT
from app.routes.subjects import SUBJECTS_LIST_CACHE_PREFIX
from app.services import cache, rate_limit
from typing import Optional

router = APIRouter(prefix="/admin", tags=["admin"])
security_log = logging.getLogger("mathlingo.security")


class UserStatusUpdate(BaseModel):
    is_active: bool


# Регистрация администратора.
#
# Первый администратор (пока в БД нет ни одного) раньше заводился вообще без
# авторизации: на свежем публичном стенде любой, кто первым дошёл до
# /admin/register, становился superadmin (SEC-002). Теперь бутстрап требует
# секрет из переменной окружения ADMIN_BOOTSTRAP_TOKEN в заголовке
# X-Admin-Bootstrap-Token. Без переменной бутстрап через HTTP закрыт; первого
# админа можно завести и скриптом scripts/create_admin.py.
BOOTSTRAP_HEADER = "X-Admin-Bootstrap-Token"


def _bootstrap_allowed(request: Request) -> bool:
    expected = os.getenv("ADMIN_BOOTSTRAP_TOKEN", "")
    if len(expected) < 16:
        return False
    supplied = request.headers.get(BOOTSTRAP_HEADER, "")
    return hmac.compare_digest(supplied.encode(), expected.encode())


def _admin_payload(admin: Admin) -> dict:
    return {"id": admin.id, "username": admin.username, "email": admin.email, "role": admin.role,
            "is_active": admin.is_active, "created_at": admin.created_at}


def _set_admin_cookie(response: Response, admin: Admin, amr=("pwd",)) -> None:
    response.set_cookie(
        key=ADMIN_COOKIE,
        value=create_admin_token(admin, amr=amr),
        max_age=ADMIN_SESSION_SECONDS,
        **auth_cookie_kwargs(),
    )


@router.post("/register", response_model=AdminResponse)
def register_admin(
    admin: AdminCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_admin: Optional[Admin] = Depends(get_admin_current_user_optional),
):
    admins_exist = db.query(Admin).first() is not None

    if not admins_exist:
        if not _bootstrap_allowed(request):
            security_log.warning("admin_bootstrap_denied ip=%r", rate_limit.client_ip(request))
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Создание первого администратора закрыто",
            )
        # Бутстрап первого админа: всегда superadmin, роль из запроса
        # игнорируется.
        role = "superadmin"
    else:
        if current_admin is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Регистрация нового администратора требует авторизации существующего администратора",
            )
        assert_recent_auth(request)  # создание сотрудника — чувствительное действие
        if current_admin.role != "superadmin":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Только superadmin может создавать новых администраторов",
            )
        if admin.role is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Укажите роль нового администратора (superadmin/content_manager/teacher)",
            )
        role = admin.role

    if db.query(Admin).filter(Admin.email == admin.email).first():
        raise HTTPException(status_code=400, detail="Email already registered")

    db_admin = Admin(
        username=admin.username,
        email=admin.email,
        hashed_password=hash_password(admin.password),
        role=role,
    )
    db.add(db_admin)
    db.commit()
    db.refresh(db_admin)
    security_log.info(
        "admin_created admin_id=%s role=%s by=%s",
        db_admin.id, role, current_admin.id if current_admin else "bootstrap",
    )
    # Токен в теле больше не возвращается: сессия живёт только в httpOnly-куке
    # входа (/admin/login), JS её не видит.
    return _admin_payload(db_admin)


# Вход администратора
@router.post("/login", response_model=None)
def login_admin(admin_data: AdminLogin, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = rate_limit.client_ip(request)
    rate_limit.check(request, [
        (rate_limit.ADMIN_LOGIN_PER_ACCOUNT, admin_data.email),
        (rate_limit.ADMIN_LOGIN_PER_IP, ip),
    ])

    admin = db.query(Admin).filter(Admin.email == admin_data.email).first()
    ok, new_hash = verify_and_update(admin_data.password, admin.hashed_password if admin else None)
    if not ok:
        security_log.warning("login_failed kind=admin ip=%r", ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not admin.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Аккаунт деактивирован")
    if new_hash:
        admin.hashed_password = new_hash
        db.commit()

    rate_limit.reset(rate_limit.ADMIN_LOGIN_PER_ACCOUNT, admin_data.email)
    from app.services import mfa
    if mfa.is_enabled(db, admin.id):
        # Пароль верен, но сессии ещё нет: короткий промежуточный токен в
        # httpOnly-куке, вход завершает POST /admin/login/mfa (docs/ADMIN_MFA.md).
        from app.auth import MFA_PENDING_COOKIE, MFA_PENDING_SECONDS, create_mfa_pending_token
        response.set_cookie(key=MFA_PENDING_COOKIE, value=create_mfa_pending_token(admin),
                            max_age=MFA_PENDING_SECONDS, **auth_cookie_kwargs())
        security_log.info("login_password_ok_mfa_pending kind=admin admin_id=%s", admin.id)
        return {"mfa_required": True}
    _set_admin_cookie(response, admin)
    security_log.info("login_succeeded kind=admin admin_id=%s", admin.id)
    return _admin_payload(admin)


@router.post("/logout")
def logout_admin(request: Request, response: Response):
    token = request.cookies.get(ADMIN_COOKIE)
    if token:
        revoke_token(token)
        cache.delete(f"csrf:{token}")
    response.delete_cookie(
        key=ADMIN_COOKIE, path="/", secure=COOKIE_SECURE, samesite=COOKIE_SAMESITE, httponly=True,
    )
    return {"message": "Вы вышли из системы"}


@router.get("/me", response_model=AdminAccountResponse)
def admin_me(current_admin: Admin = Depends(get_admin_current_user)):
    """Текущий staff-аккаунт. Заодно выдаёт CSRF-токен админской сессии (main.py)."""
    return current_admin


@router.put("/me/appearance")
def admin_set_appearance(data: AppearanceIn, db: Session = Depends(get_db),
                         current_admin: Admin = Depends(get_admin_current_user)):
    """Оформление админки текущего сотрудника (docs/APPEARANCE.md)."""
    current_admin.appearance = data.model_dump()
    db.commit()
    return {"appearance": current_admin.appearance}


@router.delete("/me/appearance")
def admin_clear_appearance(db: Session = Depends(get_db),
                           current_admin: Admin = Depends(get_admin_current_user)):
    """Вернуть «не выбиралось» (NULL) для текущего сотрудника."""
    current_admin.appearance = None
    db.commit()
    return {"appearance": None}


# Получение списка всех пользователей (для админа)
@router.get("/users", response_model=List[UserResponse])
def get_all_users(
        skip: int = Query(default=0, ge=0),
        limit: int = Query(default=100, ge=1, le=500),
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(get_admin_current_user)
):
    # Статус репетитора — одним LEFT JOIN, а не запросом на строку: список
    # пользователей открывают часто, и N+1 здесь дорог. Пользователь без
    # профиля получает None и в таблице просто ничего не показывает.
    rows = (
        db.query(User, TutorProfile.status)
        .outerjoin(TutorProfile, TutorProfile.user_id == User.id)
        .order_by(User.id.asc())
        .offset(skip)
        .limit(limit)
        .all()
    )
    out = []
    for user, tutor_status in rows:
        item = UserResponse.model_validate(user, from_attributes=True)
        item.tutor_status = tutor_status
        out.append(item)
    return out


@router.get("/subjects", response_model=List[SubjectResponse])
def get_all_subjects(
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    current_admin: Admin = Depends(get_admin_current_user)
):
    """Получение списка всех разделов математики с подсчетом заданий"""
    # Тот же порядок, что и у ученика (routes/subjects.py): админ правит поле
    # order и должен видеть результат ровно так, как его увидит ученик.
    subjects = (
        db.query(Subject)
        .order_by(Subject.order.asc(), Subject.id.asc())
        .offset(skip)
        .limit(limit)
        .all()
    )

    # Один GROUP BY вместо COUNT на каждый раздел: разделов немного, но запрос
    # на строку в списочном эндпоинте — привычка, которая дорого обходится,
    # когда список вырастает.
    counts = dict(
        db.query(Task.subject_id, func.count(Task.id))
        .group_by(Task.subject_id)
        .all()
    )
    for subject in subjects:
        subject.tasks_count = counts.get(subject.id, 0)

    return subjects


@router.post("/subjects", response_model=SubjectResponse)
def create_subject(
        subject: SubjectCreate,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT)
):
    """Создание нового раздела математики"""
    # Проверка на уникальность кода раздела
    existing = db.query(Subject).filter(Subject.code == subject.code).first()
    if existing:
        raise HTTPException(
            status_code=400,
            detail=f"Раздел с кодом '{subject.code}' уже существует"
        )

    db_subject = Subject(**subject.dict())
    db.add(db_subject)
    db.commit()
    db.refresh(db_subject)
    cache.delete_prefix(f"{SUBJECTS_LIST_CACHE_PREFIX}:")
    return db_subject


@router.get("/subjects/{subject_id}", response_model=SubjectResponse)
def get_subject(
        subject_id: int,
        db: Session = Depends(get_db),
        current_admin: User = Depends(get_admin_current_user)
):
    """Получение информации о разделе по ID"""
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Раздел не найден")

    # Подсчет количества заданий
    subject.tasks_count = db.query(Task).filter(Task.subject_id == subject.id).count()

    return subject


@router.put("/subjects/{subject_id}", response_model=SubjectResponse)
def update_subject(
        subject_id: int,
        subject_update: SubjectUpdate,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT)
):
    """Обновление информации о разделе"""
    db_subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not db_subject:
        raise HTTPException(status_code=404, detail="Раздел не найден")

    for key, value in subject_update.dict(exclude_unset=True).items():
        setattr(db_subject, key, value)

    db.commit()
    db.refresh(db_subject)
    cache.delete_prefix(f"{SUBJECTS_LIST_CACHE_PREFIX}:")
    return db_subject


@router.delete("/subjects/{subject_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_subject(
        subject_id: int,
        force: bool = False,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(require_role("superadmin"))
):
    """
    Удаление раздела. Если с разделом связаны задания и force не передан —
    отказывает с confirmation_required, чтобы фронтенд мог переспросить
    подтверждение и повторить запрос с force=true (см. SubjectsPanel.tsx).
    С force=true отвязывает задания и карты приключений перед удалением.
    """
    db_subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not db_subject:
        raise HTTPException(status_code=404, detail="Раздел не найден")

    # Проверяем, есть ли задания, связанные с этим разделом
    tasks_count = db.query(Task).filter(Task.subject_id == subject_id).count()
    if tasks_count > 0 and not force:
        return JSONResponse(
            status_code=400,
            content={
                "detail": f"Нельзя удалить раздел, так как с ним связано {tasks_count} заданий",
                "status": "confirmation_required",
                "related_data": {"tasks_count": tasks_count},
            },
        )

    if tasks_count > 0:
        db.query(Task).filter(Task.subject_id == subject_id).update(
            {"subject_id": None}, synchronize_session=False
        )

    adventure_maps = db.query(AdventureMap).filter(AdventureMap.subject_id == subject_id).all()
    for adventure_map in adventure_maps:
        adventure_map.subject_id = None

    db.delete(db_subject)
    db.commit()
    cache.delete_prefix(f"{SUBJECTS_LIST_CACHE_PREFIX}:")
    return None


# Управление учётками пользователей — только superadmin. teacher/content_manager
# работают с учащимися только на чтение (просмотр прогресса), см.
# docs/roadmap/product-technical-plan.md (R1, §5). Тронуто заодно с bulk-status
# ниже, чтобы не оставлять одиночный и массовый эндпоинты с разными правами.
@router.put("/users/{user_id}/status")
def update_user_status(
        user_id: int,
        status_update: UserStatusUpdate,  # Используем модель Pydantic
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(require_role("superadmin"))
):
    """Обновление статуса пользователя"""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Пользователь не найден")

    user.is_active = status_update.is_active  # Используем is_active из модели
    if not status_update.is_active:
        # Повторная активация не должна оживлять старые токены.
        invalidate_all_sessions(user)
    db.commit()
    return {"message": f"Пользователь {'активирован' if status_update.is_active else 'деактивирован'} успешно"}


@router.put("/users/{user_id}/level")
def update_user_level(
        user_id: int,
        body: UserLevelUpdate,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(require_role("superadmin", "content_manager", "teacher")),
):
    """Админ/преподаватель переопределяет учебный уровень ученика (или сбрасывает
    в null). Ученик может задать его и сам через PUT /api/me/level."""
    if body.level is not None and body.level not in User.LEVELS:
        raise HTTPException(status_code=400, detail="Недопустимый учебный уровень")
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Пользователь не найден")
    user.level = body.level
    db.commit()
    return {"id": user.id, "level": user.level}


@router.post("/users/bulk-status")
def bulk_update_user_status(
        body: UserBulkStatusUpdate,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(require_role("superadmin")),
):
    updated = (
        db.query(User)
        .filter(User.id.in_(body.ids))
        .update(
            {"is_active": body.is_active}
            if body.is_active
            else {"is_active": False, "token_valid_after": datetime.utcnow().replace(microsecond=0)},
            synchronize_session=False,
        )
    )
    db.commit()
    return {"updated_count": updated}


@router.delete("/users/{user_id}")
def delete_user(
        user_id: int,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(require_role("superadmin"))
):
    """Delete a user"""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    # Optional: Handle related tasks
    db.query(Task).filter(Task.owner_id == user_id).update({Task.owner_id: None})

    db.delete(user)
    db.commit()
    return {"message": "User deleted successfully"}


# Список staff-аккаунтов для зоны "Пользователи и роли" — управление ролями
# целиком в руках superadmin, поэтому и список только для superadmin.
@router.get("/admins", response_model=List[AdminAccountResponse])
def list_admins(
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(require_role("superadmin")),
):
    return db.query(Admin).order_by(Admin.id).all()


# Просмотр аудита: superadmin видит всё, content_manager — только свои
# действия, teacher не видит вовсе (см. docs/roadmap/product-technical-plan.md,
# R1 §5 — "Просмотр аудита | ✅ | частично (свои действия) | ❌").
@router.get("/audit-log", response_model=List[AuditLogResponse])
def list_audit_log(
        skip: int = Query(default=0, ge=0),
        limit: int = Query(default=100, ge=1, le=500),
        entity_type: Optional[str] = None,
        actor_admin_id: Optional[int] = None,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(get_admin_current_user),
):
    if current_admin.role == "teacher":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Аудит недоступен для роли teacher")

    if current_admin.role == "content_manager":
        if actor_admin_id is not None and actor_admin_id != current_admin.id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Доступны только свои действия")
        actor_admin_id = current_admin.id

    query = db.query(AuditLog)
    if entity_type is not None:
        query = query.filter(AuditLog.entity_type == entity_type)
    if actor_admin_id is not None:
        query = query.filter(AuditLog.actor_admin_id == actor_admin_id)

    return query.order_by(AuditLog.id.desc()).offset(skip).limit(limit).all()


# --- Диагностика (R2 task 3) ---
# Куратор собирает набор УЖЕ опубликованных заданий темы — отдельного
# review-цикла для диагностики нет, ревью прошли сами задания.

def _validate_diagnostic_tasks(db: Session, skill_id: int, task_ids: List[int]) -> None:
    if not task_ids:
        raise HTTPException(status_code=400, detail="Диагностика не может быть пустой")
    tasks = db.query(Task).filter(Task.id.in_(task_ids)).all()
    found_ids = {t.id for t in tasks}
    missing = set(task_ids) - found_ids
    if missing:
        raise HTTPException(status_code=404, detail=f"Задания не найдены: {sorted(missing)}")
    not_published = [t.id for t in tasks if t.status != "published"]
    if not_published:
        raise HTTPException(status_code=400, detail=f"Задания не опубликованы: {sorted(not_published)}")
    wrong_skill = [t.id for t in tasks if t.skill_id != skill_id]
    if wrong_skill:
        raise HTTPException(status_code=400, detail=f"Задания не относятся к теме: {sorted(wrong_skill)}")


@router.post("/diagnostics", response_model=DiagnosticResponse)
def create_diagnostic(
        body: DiagnosticCreate,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT),
):
    skill = db.query(Skill).filter(Skill.id == body.skill_id).first()
    if not skill:
        raise HTTPException(status_code=404, detail="Тема не найдена")
    _validate_diagnostic_tasks(db, body.skill_id, body.task_ids)

    diagnostic = Diagnostic(
        skill_id=body.skill_id,
        task_ids=body.task_ids,
        created_by_admin_id=current_admin.id,
    )
    db.add(diagnostic)
    db.commit()
    db.refresh(diagnostic)
    return diagnostic


@router.get("/diagnostics", response_model=List[DiagnosticResponse])
def list_diagnostics(
        skill_id: Optional[int] = None,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(get_admin_current_user),
):
    query = db.query(Diagnostic)
    if skill_id is not None:
        query = query.filter(Diagnostic.skill_id == skill_id)
    return query.order_by(Diagnostic.id.desc()).all()


@router.put("/diagnostics/{diagnostic_id}", response_model=DiagnosticResponse)
def update_diagnostic(
        diagnostic_id: int,
        body: DiagnosticUpdate,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(CAN_MANAGE_CONTENT),
):
    diagnostic = db.query(Diagnostic).filter(Diagnostic.id == diagnostic_id).first()
    if not diagnostic:
        raise HTTPException(status_code=404, detail="Диагностика не найдена")

    update_data = body.dict(exclude_unset=True)
    if "task_ids" in update_data:
        _validate_diagnostic_tasks(db, diagnostic.skill_id, update_data["task_ids"])

    for key, value in update_data.items():
        setattr(diagnostic, key, value)

    db.commit()
    db.refresh(diagnostic)
    return diagnostic
