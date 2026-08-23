# app/routes/gamification_maps.py
"""
Карта приключений: локации и группы заданий для ученика — выделено из
gamification.py при разбиении по доменам (R4), см.
docs/roadmap/product-technical-plan.md.
"""
from fastapi import APIRouter, Depends, HTTPException, status, Request
from sqlalchemy.orm import Session
import json
from typing import List
import jwt
import os

from app.database import get_db
from app.models import Admin, AdventureMap, MapLocation, TaskGroup, Task, User, UserProgress
from app.auth import get_token_from_request, require_role
from app.schemas import AdventureMapCreate, AdventureMapResponse

SECRET_KEY = os.getenv("SECRET_KEY")
ALGORITHM = "HS256"

router = APIRouter(prefix="/gamification", tags=["gamification"])


# Функция для получения пользователя или администратора по токену
def get_any_user(request: Request, db: Session = Depends(get_db)):
    """
    Tries to get a user or admin by token.
    First checks for admin token, then user token.
    """
    token = get_token_from_request(request)

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token is missing"
        )

    try:
        # Здесь раньше печатались в stdout префикс SECRET_KEY, сам токен и его
        # payload, разобранный БЕЗ проверки подписи, — отладка, пережившая свою
        # задачу. Разбор с проверкой подписи (по умолчанию) — единственный,
        # который тут допустим.
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])

        user_email = payload.get("sub")
        user_role = payload.get("role")


        # First try to authenticate as admin if role is specified
        if user_role == "admin":
            admin = db.query(Admin).filter(Admin.email == user_email).first()
            if admin:
                return admin

        # If not admin or admin not found, try as regular user
        user = db.query(User).filter(User.email == user_email).first()
        if user:
            return user

        # If no user found with the token's email
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found"
        )
    except jwt.exceptions.PyJWTError:
        # Причину наружу не отдаём: она подсказывает подбирающему токен,
        # насколько он близок (истёк / не та подпись / битый формат).
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token"
        )


# --- Маршруты для карты приключений ---

@router.post("/maps/", response_model=AdventureMapResponse)
def create_map(
        map_data: AdventureMapCreate,
        db: Session = Depends(get_db),
        current_admin: Admin = Depends(require_role("superadmin", "content_manager"))
):
    """Создать новую карту приключений (только для администраторов)"""
    new_map = AdventureMap(
        name=map_data.name,
        description=map_data.description,
        background_image=map_data.background_image,
        subject_id=map_data.subject_id
    )
    db.add(new_map)
    db.commit()
    db.refresh(new_map)
    return new_map


@router.get("/maps/{subject_id}", response_model=List[AdventureMapResponse])
def get_maps_by_subject(
        subject_id: int,
        request: Request,
        db: Session = Depends(get_db)
):
    """Получить все карты для указанного предмета"""
    # Check for admin token in Authorization header first
    auth_header = request.headers.get("Authorization")
    admin_user = None

    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.split(" ")[1]
        try:
            # Verify with admin token
            payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
            email = payload.get("sub")
            role = payload.get("role")

            if role == "admin":
                admin_user = db.query(Admin).filter(Admin.email == email).first()
        except (jwt.exceptions.InvalidSignatureError, jwt.exceptions.PyJWTError):
            # Failed admin token check, continue to cookie check
            pass

    # If admin authentication succeeded, use admin user
    # Админ уже опознан по Bearer-токену; иначе пробуем куку пользователя.
    if not admin_user:
        # Try regular user authentication with cookie
        try:
            token = request.cookies.get("token")
            if not token:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentication token missing"
                )

            payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
            user_email = payload.get("sub")

            user = db.query(User).filter(User.email == user_email).first()
            if not user:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="User not found"
                )

        except jwt.exceptions.PyJWTError:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid authentication token"
            )

    # Fetch maps for the specified subject
    maps = db.query(AdventureMap).filter(AdventureMap.subject_id == subject_id).all()
    return maps


@router.get("/map/{map_id}", response_model=AdventureMapResponse)
def get_map_by_id(
        map_id: int,
        request: Request,
        db: Session = Depends(get_db)
):
    """Получить карту по её идентификатору"""
    # Пытаемся аутентифицировать как пользователя, так и администратора
    user = get_any_user(request, db)

    # Получаем карту по ID
    adventure_map = db.query(AdventureMap).filter(AdventureMap.id == map_id).first()
    if not adventure_map:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Карта не найдена")

    return adventure_map


@router.get("/maps/{map_id}/data")
def get_map_data(
        map_id: int,
        request: Request,
        db: Session = Depends(get_db)
):
    """Получить полные данные карты со всеми локациями и группами заданий"""

    # Check for admin token in Authorization header first
    auth_header = request.headers.get("Authorization")
    admin_user = None
    user = None

    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.split(" ")[1]
        try:
            # Verify with admin token
            payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
            email = payload.get("sub")
            role = payload.get("role")

            if role == "admin":
                admin_user = db.query(Admin).filter(Admin.email == email).first()
                if admin_user:
                    user = admin_user  # Use admin as the authenticated user
        except jwt.exceptions.PyJWTError:
            # Continue to cookie check if admin auth fails
            pass

    # If admin authentication failed, try regular user authentication with cookie
    if not user:
        try:
            cookie_token = request.cookies.get("token")
            if not cookie_token:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentication token missing"
                )

            payload = jwt.decode(cookie_token, SECRET_KEY, algorithms=[ALGORITHM])
            user_email = payload.get("sub")

            user = db.query(User).filter(User.email == user_email).first()
            if not user:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="User not found"
                )

        except jwt.exceptions.PyJWTError:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid authentication token"
            )

    # Now that authentication is handled, proceed with the original function logic
    adventure_map = db.query(AdventureMap).filter(AdventureMap.id == map_id).first()
    if not adventure_map:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Карта не найдена")

    # Get all locations for this map
    locations = db.query(MapLocation).filter(MapLocation.adventure_map_id == map_id).all()

    # Get user progress (only if this is a regular user, not an administrator)
    user_id = getattr(user, 'id', None)
    user_progress = None

    if isinstance(user, User):
        user_progress = db.query(UserProgress).filter(UserProgress.user_id == user.id).first()

        if not user_progress:
            # Create progress record if it doesn't exist
            user_progress = UserProgress(
                user_id=user.id,
                current_level=1,
                total_points=0,
                completed_locations="[]",
                unlocked_achievements="[]"
            )
            db.add(user_progress)
            db.commit()
            db.refresh(user_progress)
    else:
        # For administrator create a fake progress object
        user_progress = UserProgress(
            user_id=0,
            current_level=1,
            total_points=0,
            completed_locations="[]",
            unlocked_achievements="[]"
        )

    # Convert JSON strings to lists
    completed_locations = json.loads(user_progress.completed_locations)
    unlocked_achievements = json.loads(user_progress.unlocked_achievements)

    # Determine unlocked locations (first is always unlocked)
    unlocked_locations = []

    for location in locations:
        # Admin sees all locations
        if isinstance(user, Admin):
            unlocked_locations.append(location.id)
        else:
            # For regular users follow unlocking rules
            if location.unlocked_by_location_id is None:
                unlocked_locations.append(location.id)
            elif location.unlocked_by_location_id in completed_locations:
                unlocked_locations.append(location.id)

    # Группы и задания — два запроса на всю карту, а не по запросу на локацию и
    # ещё по одному на группу. На карте из 10 локаций по 3 группы это было
    # больше сорока round-trip'ов на одно открытие карты.
    location_ids = [loc.id for loc in locations]
    groups_by_location: dict[int, list] = {}
    task_ids_by_group: dict[int, list] = {}
    if location_ids:
        all_groups = db.query(TaskGroup).filter(TaskGroup.location_id.in_(location_ids)).all()
        for g in all_groups:
            groups_by_location.setdefault(g.location_id, []).append(g)

        group_ids = [g.id for g in all_groups]
        if group_ids:
            rows = (
                db.query(Task.task_group_id, Task.id)
                .filter(Task.task_group_id.in_(group_ids))
                .all()
            )
            for group_id, task_id in rows:
                task_ids_by_group.setdefault(group_id, []).append(task_id)

    location_data = []
    for location in locations:
        task_groups = groups_by_location.get(location.id, [])

        task_group_data = []
        for group in task_groups:
            task_ids = task_ids_by_group.get(group.id, [])

            task_group_data.append({
                "id": group.id,
                "name": group.name,
                "description": group.description,
                "difficulty": group.difficulty,
                "reward_points": group.reward_points,
                "tasks": task_ids
            })

        location_data.append({
            "id": location.id,
            "name": location.name,
            "description": location.description,
            "position_x": location.position_x,
            "position_y": location.position_y,
            "icon_url": location.icon_url,
            "taskGroups": task_group_data
        })

    # Build response
    response = {
        "map": {
            "id": adventure_map.id,
            "name": adventure_map.name,
            "description": adventure_map.description,
            "background_image": adventure_map.background_image,
            "subject_id": adventure_map.subject_id,
            "locations": location_data
        },
        "userProgress": {
            "level": user_progress.current_level,
            "totalPoints": user_progress.total_points,
            "completedLocations": completed_locations,
            "unlockedLocations": unlocked_locations,
            "unlockedAchievements": unlocked_achievements
        }
    }

    return response
