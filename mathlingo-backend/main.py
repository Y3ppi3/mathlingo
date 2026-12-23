
import logging
import os
import time
from contextlib import contextmanager
from contextlib import asynccontextmanager

from anyio import CancelScope, to_thread
from fastapi import Depends, FastAPI, Response, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from pathlib import Path

from app.config import IS_LOCAL
from app.database import get_db, MAX_DB_CONNECTIONS
from app.models import AuditLog
from app.auth import get_admin_current_user_optional
from app.services import cache, feature_flags, observability
from app.static_site import make_admin_navigation_middleware, mount_frontend
from app.security import make_csrf_middleware, make_security_headers_middleware
from app.routes import (
    users, tasks, admin, admin_mfa, admin_tasks, admin_ai, admin_ai_gateway, admin_ai_playground, admin_ai_prompts, admin_content_quality,
    gamification_maps, gamification_tasks, gamification_mastery,
    subjects, subject_operations, skills, game_scenarios, dashboard, password_reset,
    games, admin_games_analytics, assessment, exam, admin_exam,
    tutors, admin_tutors, payments, learning, platform, system, teacher, onboarding, admin_catalog, roster, university, tariffs,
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


# Interactive API docs only outside production: the schema lists every admin
# endpoint and parameter, which is a ready map for an attacker (SEC-011).
_docs_enabled = IS_LOCAL or os.getenv("API_DOCS_ENABLED", "").strip().lower() in {"1", "true", "yes"}
app = FastAPI(
    title="MathLingo API",
    lifespan=lifespan,
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
)

if not logging.getLogger().handlers:
    # Structured enough to grep, never with secrets: see app/security.py and
    # app/services/rate_limit.py for what is logged.
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
# request id в каждой строке лога; LOG_FORMAT=json — структурированные записи (docs/SYSTEM_HEALTH.md).
observability.configure_logging(os.getenv("LOG_FORMAT", "text").strip().lower())


@app.exception_handler(Exception)
async def unhandled_exception(request: Request, exc: Exception):
    """No stack traces, SQL or file paths in responses; details go to the log."""
    await cache.run_off_loop(observability.record_error, exc, observability.route_template(request),
                             limiter=observability.LIMITER)
    logging.getLogger("mathlingo.errors").exception("unhandled_error path=%s", request.url.path)
    # request_id помогает найти запись в логе; других подробностей в ответе нет.
    return JSONResponse({"detail": "Внутренняя ошибка сервера", "request_id": observability.request_id_var.get()},
                        status_code=500)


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


# В продакшене (Dockerfile.prod) собранный фронт лежит рядом и отдаётся этим же
# приложением (см. mount_frontend в конце файла).
FRONTEND_DIST = Path(os.getenv("FRONTEND_DIST", "/app/frontend")).resolve()
app.middleware("http")(make_admin_navigation_middleware(FRONTEND_DIST))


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
if IS_LOCAL:
    origins = list(dict.fromkeys(origins + DEV_ORIGINS))
# In production an empty CORS_ORIGINS means "same origin only". Previously it
# fell back to the localhost list, which then received credentialed CORS
# responses in production (SEC-010).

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

# CSRF is registered before CORS so that it runs inside it: its 403 responses
# still carry CORS headers and stay readable for a cross-origin dev frontend
# (studentApi.ts retries once after refreshing the token).
app.middleware("http")(make_csrf_middleware(origins, lan_origin_regex))


@contextmanager
def _flag_session():
    gen = app.dependency_overrides.get(get_db, get_db)()
    try:
        yield next(gen)
    finally:
        gen.close()


# Режим обслуживания (флаг maintenance_mode): ученический API отвечает 503,
# админка и проверки здоровья работают. Внутри CSRF-слоя — отказ без побочных эффектов.
app.middleware("http")(feature_flags.make_maintenance_middleware(_flag_session))

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=lan_origin_regex,
    allow_credentials=True,  # Важно для передачи куки
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-CSRF-Token", "X-Admin-Bootstrap-Token"],
    # X-CSRF-Token обязателен здесь: при разных origin браузер скрывает от JS
    # любой нестандартный заголовок ответа без явного expose_headers.
    expose_headers=["X-CSRF-Token", "Retry-After"],
    max_age=86400,           # Кэширование preflight запросов на 24 часа
)

# Registered last, so it is the outermost layer and decorates every response,
# CORS and CSRF rejections included.
app.middleware("http")(make_security_headers_middleware())


@app.middleware("http")
async def request_context(request: Request, call_next):
    """Самый внешний слой: request id и агрегаты времени ответа (observability)."""
    rid = observability.new_request_id(request.headers.get("x-request-id"))
    # Без reset: обработчик необработанных исключений (ServerErrorMiddleware)
    # выполняется снаружи этого слоя и тоже должен видеть request id.
    # Каждый запрос выполняется в своей копии контекста.
    observability.request_id_var.set(rid)
    started = time.perf_counter()
    status_code = 500
    try:
        response = await call_next(request)
        status_code = response.status_code
        response.headers["X-Request-ID"] = rid
        return response
    finally:
        elapsed_ms = (time.perf_counter() - started) * 1000
        # shield: отключившийся клиент не должен отменять запись метрики.
        with CancelScope(shield=True):
            await cache.run_off_loop(observability.record, observability.route_template(request),
                                     status_code, elapsed_ms, limiter=observability.LIMITER)

# Regular routes
app.include_router(admin.router)
app.include_router(admin_mfa.router)
app.include_router(admin_tasks.router)
app.include_router(admin_ai.router)
app.include_router(admin_ai_gateway.router)
app.include_router(admin_ai_playground.router)
app.include_router(admin_ai_prompts.router)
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
app.include_router(tutors.router, prefix="/api", tags=["tutors"],
                   dependencies=[Depends(feature_flags.require_feature("tutors"))])
app.include_router(payments.router)
app.include_router(learning.student_router)
app.include_router(learning.router)
app.include_router(teacher.account_router)
app.include_router(teacher.teacher_router)
app.include_router(teacher.university_router)
app.include_router(teacher.admin_router)
app.include_router(onboarding.router)
app.include_router(admin_catalog.router)
app.include_router(roster.router)
app.include_router(university.router)
app.include_router(university.admin_router)
app.include_router(tariffs.router)
app.include_router(tariffs.admin_router)
app.include_router(platform.student_router)
app.include_router(platform.admin_router)
app.include_router(system.router)


# --- Фронтенд ---
#
# В продакшене (Dockerfile.prod) собранный фронт лежит рядом и отдаётся этим же
# приложением: один origin — значит кука SameSite=strict доходит и CORS не
# нужен. В разработке каталога сборки нет, фронт поднимает Vite, и здесь
# остаётся обычный JSON-ответ.


@app.get("/healthz", include_in_schema=False)
async def healthz():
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
