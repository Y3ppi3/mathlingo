
import os
import secrets
from contextlib import asynccontextmanager

from anyio import to_thread
from fastapi import FastAPI, Response, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from pathlib import Path

from app.config import IS_LOCAL
from app.database import get_db, MAX_DB_CONNECTIONS
from app.models import AuditLog
from app.auth import get_admin_current_user_optional
from app.services import cache
from app.static_site import mount_frontend
from app.routes import (
    users, tasks, admin, admin_tasks, admin_ai, admin_content_quality,
    gamification_maps, gamification_tasks, gamification_mastery,
    subjects, subject_operations, skills, game_scenarios, dashboard, password_reset,
    games, admin_games_analytics, assessment, exam, admin_exam,
    tutors, admin_tutors,
)
from app.routes.admin_gamification import router as admin_gamification_router

@asynccontextmanager
async def lifespan(_app: FastAPI):
    """
    Согласует пул потоков с пулом соединений к БД.

    Почти все эндпоинты объявлены обычным `def`, а не `async def`, поэтому
    Starlette выполняет их в пуле потоков anyio. По умолчанию в нём 40 потоков,
    тогда как соединений к БД у процесса всего MAX_DB_CONNECTIONS (по умолчанию
    30). Под нагрузкой лишние потоки берут запрос, доходят до первого обращения
    к БД и встают в очередь за соединением — запрос выглядит «принятым», но
    висит. Ограничиваем число одновременно обрабатываемых запросов размером
    пула: очередь честно образуется на входе, а не внутри обработчика.
    """
    to_thread.current_default_thread_limiter().total_tokens = MAX_DB_CONNECTIONS
    yield


app = FastAPI(title="MathLingo API", lifespan=lifespan)

CSRF_TOKEN_EXPIRY = 3600


def _csrf_key(auth_token: str) -> str:
    return f"csrf:{auth_token}"


@app.middleware("http")
async def csrf_protection(request: Request, call_next):
    # Пути, которые не требуют CSRF-защиты. Password-reset сюда попадает
    # явно (не только "нет auth-cookie" по умолчанию) — сценарий нарочно
    # рассчитан на анонимного пользователя, но стейл-cookie от истёкшей
    # сессии не должна ломать этот флоу требованием CSRF-токена.
    exempt_paths = [
        "/api/login/", "/api/register/", "/api/logout/",
        "/api/password-reset/request", "/api/password-reset/confirm",
    ]

    # Админка использует Bearer-токен в заголовке Authorization, а не cookie-сессию,
    # поэтому она не подвержена CSRF (браузер не может подставить этот заголовок сам)
    # и должна быть исключена из проверки независимо от посторонней cookie "token".
    is_admin_path = request.url.path.startswith("/admin")

    # Пропускаем проверку CSRF для исключенных путей, админки или для безопасных методов
    if is_admin_path or request.url.path in exempt_paths or request.method in ["GET", "HEAD", "OPTIONS"]:
        response = await call_next(request)

        # Для запросов, которые возвращают информацию о пользователе, устанавливаем новый CSRF-токен
        if request.url.path == "/api/me" and request.method == "GET":
            auth_token = request.cookies.get("token")
            if auth_token:
                csrf_token = secrets.token_hex(16)
                # SETEX сам обрабатывает истечение — раньше это был dict в
                # памяти процесса uvicorn: токен, выданный одним worker'ом,
                # не проходил проверку в другом, а рестарт ронял все сессии
                # разом. Redis убирает оба случая (R4).
                cache.get_client().setex(_csrf_key(auth_token), CSRF_TOKEN_EXPIRY, csrf_token)
                response.headers["X-CSRF-Token"] = csrf_token

        return response

    # Для методов, изменяющих данные, проверяем CSRF-токен
    if request.method in ["POST", "PUT", "DELETE", "PATCH"]:
        auth_token = request.cookies.get("token")

        # Если пользователь не аутентифицирован, пропускаем проверку CSRF
        if not auth_token:
            return await call_next(request)

        # Получаем CSRF-токен из заголовка
        csrf_token = request.headers.get("X-CSRF-Token")

        # Проверяем наличие CSRF-токена
        if not csrf_token:
            return JSONResponse(
                content={"detail": "CSRF-токен отсутствует"},
                status_code=403
            )

        # Проверяем валидность CSRF-токена (отсутствие в Redis = не найден
        # или уже истёк — TTL уже отработал, отдельная проверка не нужна).
        stored_token = cache.get_client().get(_csrf_key(auth_token))
        if not stored_token or stored_token != csrf_token:
            return JSONResponse(
                content={"detail": "Недействительный CSRF-токен"},
                status_code=403
            )
    return await call_next(request)


AUDIT_METHODS = {"POST", "PUT", "PATCH", "DELETE"}

# Единственный admin-only мутирующий эндпоинт вне префикса /admin — легаси
# POST /api/tasks/ в app/routes/tasks.py (require_role, но смонтирован под
# /api вместе со студенческими роутами). Явно перечисляем, а не расширяем
# правило до "любой /api путь с admin-ролью", чтобы не аудировать студенческие
# мутации (/api/login/, /api/me/update и т.д.) заодно.
AUDITED_NON_ADMIN_PATHS = {"/api/tasks/"}

# На момент запроса login/register ещё нет токена, поэтому actor_admin_id
# всегда NULL ("аноним") — это архитектурно неизбежно, а не баг. Но потерять
# ЧЕЙ это был login-запрос было бы плохо для security-аудита (нельзя увидеть
# перебор пароля к конкретному аккаунту), поэтому для этих двух путей кладём
# email из тела запроса в entity_id.
LOGIN_LIKE_PATHS = {"/admin/login", "/admin/register"}


def _parse_admin_audit_path(path: str):
    """
    Best-effort разбор <prefix>/<entity_type>[/<id>[/<action>]] — не
    полноценная семантическая классификация, просто удобные для фильтрации
    поля поверх того, что и так есть в path/method.
    """
    prefix = "/admin" if path.startswith("/admin") else "/api"
    segments = [s for s in path[len(prefix):].split("/") if s]
    if not segments:
        return None, None, None

    entity_type = segments[0]
    entity_id = None
    action = None
    if len(segments) >= 2 and segments[1].isdigit():
        entity_id = segments[1]
        if len(segments) >= 3:
            action = segments[2]
    elif len(segments) >= 2:
        action = segments[1]
    return entity_type, entity_id, action


@app.middleware("http")
async def audit_logging(request: Request, call_next):
    """
    Пишет audit_log для КАЖДОГО мутирующего запроса под /admin — успешного
    или нет (включая 401/403 — попытка тоже сигнал). Реализовано мидлварью,
    а не точечными вызовами в эндпоинтах, чтобы покрытие не зависело от
    того, вспомнил ли автор нового роута про логирование (см.
    docs/roadmap/product-technical-plan.md, R1 §1.3 и DoD).
    """
    # Тело запроса нужно прочитать ДО call_next: BaseHTTPMiddleware кэширует
    # поток запроса только в этом порядке (читаешь -> он реплеится вниз по
    # цепочке), а не наоборот — прочитать после call_next уже нечего, поток
    # к этому моменту вычитан обработчиком ниже.
    login_email = None
    if request.url.path in LOGIN_LIKE_PATHS and request.method in AUDIT_METHODS:
        try:
            body = await request.json()
            login_email = body.get("email")
        except Exception:
            pass

    response = await call_next(request)

    is_audited_path = request.url.path.startswith("/admin") or request.url.path in AUDITED_NON_ADMIN_PATHS
    if request.method in AUDIT_METHODS and is_audited_path:
        # Уважаем app.dependency_overrides[get_db], чтобы в тестах мидлварь
        # писала в ту же (тестовую) БД, что и остальное приложение, а не в
        # отдельную "боевую" — мидлварь не проходит через DI и иначе взяла
        # бы реальный get_db в обход подмены.
        db_dependency = app.dependency_overrides.get(get_db, get_db)
        db_gen = db_dependency()
        db = next(db_gen)
        try:
            current_admin = get_admin_current_user_optional(request, db)
            entity_type, entity_id, action = _parse_admin_audit_path(request.url.path)
            if login_email:
                entity_id = login_email
            db.add(AuditLog(
                actor_admin_id=current_admin.id if current_admin else None,
                actor_role=current_admin.role if current_admin else None,
                method=request.method,
                path=request.url.path,
                entity_type=entity_type,
                entity_id=entity_id,
                action=action,
                status_code=response.status_code,
            ))
            db.commit()
        finally:
            try:
                next(db_gen)
            except StopIteration:
                pass

    return response

# CORS.
#
# В штатном продакшене (Dockerfile.prod) фронт отдаётся тем же приложением, то
# есть origin один и CORS не участвует вообще. Список ниже нужен для разработки
# и для случая, когда фронт намеренно вынесен на отдельный домен.
#
# Продакшен-домены задаются переменной CORS_ORIGINS через запятую, а не правкой
# кода: раньше сюда дописывали адреса руками, и список успел зарасти чужими
# LAN-адресами, которых давно нет.
DEV_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8000",
]

origins = [o.strip().rstrip("/") for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()]
if IS_LOCAL or not origins:
    origins = list(dict.fromkeys(origins + DEV_ORIGINS))

# R4: сжимает тела ответов от 1KB — в первую очередь dashboard/overview и
# списки (subjects/skills/tasks), самые крупные JSON-ответы в проекте.
app.add_middleware(GZipMiddleware, minimum_size=1000)

# В локальном режиме дополнительно разрешаем ЛЮБОЙ адрес из приватных
# LAN-подсетей на дев-портах — чтобы заходить с телефона/планшета без правки
# списка origins под каждый IP. В production (IS_LOCAL=False) регэксп не
# подключается, работает только явный список выше.
lan_origin_regex = (
    r"http://(?:localhost|127\.0\.0\.1|(?:192\.168|10|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}):(?:5173|5174|8000)"
    if IS_LOCAL else None
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=lan_origin_regex,
    allow_credentials=True,  # Важно для передачи куки
    allow_methods=["*"],     # Разрешаем все методы
    allow_headers=["*"],     # Разрешаем все заголовки
    # X-CSRF-Token обязателен здесь: фронтенд (5173) и бэкенд (8000) — разные
    # origin, а без явного expose_headers браузер скрывает от JS ЛЮБОЙ
    # нестандартный заголовок ответа независимо от того, fetch это или axios.
    # Без этой строки response.headers['x-csrf-token'] на клиенте всегда
    # undefined — токен в Redis выпускается исправно, но JS его не видит.
    expose_headers=["Content-Type", "Authorization", "X-CSRF-Token"],
    max_age=86400,           # Кэширование preflight запросов на 24 часа
)

# Regular routes
app.include_router(admin.router)
app.include_router(admin_tasks.router)
app.include_router(admin_ai.router)
app.include_router(admin_content_quality.router)
app.include_router(admin_tutors.router)
app.include_router(users.router, prefix="/api", tags=["users"])
app.include_router(password_reset.router)
app.include_router(tasks.router, prefix="/api", tags=["tasks"])
app.include_router(subjects.router, prefix="/api/subjects", tags=["subjects"])
app.include_router(gamification_maps.router)
app.include_router(gamification_tasks.router)
app.include_router(gamification_mastery.router)
app.include_router(admin_gamification_router)
app.include_router(subject_operations.router)
app.include_router(skills.router)
app.include_router(game_scenarios.router)
app.include_router(game_scenarios.student_router)
app.include_router(games.router)
app.include_router(assessment.router)
app.include_router(exam.router)
app.include_router(admin_games_analytics.router)
app.include_router(admin_exam.router)
app.include_router(dashboard.router)
app.include_router(tutors.router, prefix="/api", tags=["tutors"])


# --- Фронтенд ---
#
# В продакшене (Dockerfile.prod) собранный фронт лежит рядом и отдаётся этим же
# приложением: один origin — значит кука SameSite=strict доходит и CORS не
# нужен. В разработке каталога сборки нет, фронт поднимает Vite, и здесь
# остаётся обычный JSON-ответ.
FRONTEND_DIST = Path(os.getenv("FRONTEND_DIST", "/app/frontend")).resolve()


@app.get("/healthz", include_in_schema=False)
def healthz():
    """Проверка живости для хостинга: без обращения к БД, чтобы health-чек не
    падал вместе с базой и не перезапускал сервис по кругу.

    Объявлен ДО mount_frontend: тот вешает catch-all на /{path}, а FastAPI
    берёт первый подошедший маршрут в порядке регистрации. Объявленный ниже
    /healthz отдавал бы страницу приложения вместо JSON — проверено вживую."""
    return {"status": "ok"}


# Подключаем фронт последним — его catch-all должен пропустить вперёд все
# реальные маршруты.
_frontend_mounted = mount_frontend(app, FRONTEND_DIST)

if not _frontend_mounted:
    @app.get("/")
    def home():
        return {"message": "Добро пожаловать в MathLingo API!"}
