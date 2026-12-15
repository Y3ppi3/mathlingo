# app/static_site.py
"""
Отдача собранного фронтенда тем же приложением, что и API.

Зачем это нужно именно так. Аутентификация построена на httpOnly-куке с
SameSite=strict: браузер не отправит такую куку в запрос на ДРУГОЙ сайт.
Если фронт живёт на одном домене, а API на другом, вход молча перестаёт
работать — запрос уходит без куки, сервер отвечает 401, и внешне это выглядит
как «неверный пароль». Отдавая статику и API с одного origin, мы убираем эту
проблему целиком, а заодно и необходимость в CORS.

Если каталога сборки нет (обычная работа в разработке — фронт поднимает Vite
на своём порту), модуль ничего не делает и приложение остаётся чистым API.
"""
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.routing import Match

# Префиксы, за которыми стоит API. Всё, что начинается с них, до SPA дойти не
# должно: несуществующий эндпоинт обязан вернуть 404, а не страницу приложения,
# иначе клиент получит HTML там, где ждёт JSON, и упадёт с невнятной ошибкой.
API_PREFIXES = ("api", "admin", "gamification", "docs", "redoc", "openapi.json")


# /admin is shared: the API lives there AND the admin panel's React routes
# (/admin/login, /admin/overview, ...). Before the audit every unknown /admin
# path got a JSON 404, so opening or refreshing any admin page in production
# showed {"detail":"Not Found"}. A browser navigation (Accept: text/html) to a
# path no API route matched gets the app; API clients still get 404.
SHARED_PREFIXES = ("admin",)


def _is_api_path(path: str, accept: str = "") -> bool:
    head = path.lstrip("/").split("/", 1)[0]
    if head in SHARED_PREFIXES and "text/html" in accept:
        return False
    return head in API_PREFIXES


CATCH_ALL = "/{full_path:path}"


def _has_route(app: FastAPI, request: Request, path: str) -> bool:
    """Is there a real (non catch-all) route for `path`? Uses Starlette's own
    matching: included routers are not flat APIRoute objects in this FastAPI."""
    scope = dict(request.scope, path=path, raw_path=path.encode())
    for route in app.router.routes:
        if getattr(route, "path", None) == CATCH_ALL:
            continue
        match, _ = route.matches(scope)
        if match == Match.FULL:
            return True
    return False


def mount_frontend(app: FastAPI, dist_dir: Path) -> bool:
    """
    Подключает собранный фронт. Возвращает False, если сборки нет.

    Порядок важен: вызывать ПОСЛЕ подключения всех роутеров, иначе catch-all
    перехватит их пути — FastAPI выбирает первый подошедший маршрут в порядке
    регистрации.
    """
    index = dist_dir / "index.html"
    if not index.is_file():
        return False

    # Хешированные файлы сборки (assets/index-a1b2c3.js) можно кэшировать
    # надолго: у нового содержимого будет новое имя.
    assets = dist_dir / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    # HEAD too: uptime checkers often probe with HEAD, which got 405 (INFRA-006).
    @app.api_route(CATCH_ALL, methods=["GET", "HEAD"], include_in_schema=False)
    def spa(full_path: str, request: Request):
        if _is_api_path(full_path, request.headers.get("accept", "")):
            # This catch-all always matches, so Starlette's own trailing-slash
            # redirect never fires: GET /api/subjects returned 404 here while
            # it worked under the dev server. Redirect like Starlette would.
            if full_path and not full_path.endswith("/"):
                target = "/" + full_path + "/"
                if _has_route(app, request, target):
                    query = request.url.query
                    return RedirectResponse(target + (f"?{query}" if query else ""), status_code=307)
            raise HTTPException(status_code=404, detail="Not Found")

        # Отдельные файлы из корня сборки (favicon, robots.txt, картинки).
        candidate = (dist_dir / full_path).resolve()
        if full_path and dist_dir.resolve() in candidate.parents and candidate.is_file():
            return FileResponse(candidate)

        # Всё остальное — маршруты React Router (/dashboard, /games/...).
        # Без этого прямой заход по ссылке или F5 давали бы 404.
        return FileResponse(index)

    return True


def make_admin_navigation_middleware(dist_dir: Path):
    """
    Some admin panel pages share their URL with an API endpoint
    (/admin/tutors is both a React route and GET /admin/tutors). A real route
    always wins over the catch-all, so refreshing such a page showed raw JSON.

    A top-level browser navigation asks for HTML; API calls from the app
    (axios/fetch) do not. Such navigations under /admin get the app shell.
    Registered inside the security-header and CSRF layers (see main.py).
    """
    index = dist_dir / "index.html"

    async def admin_navigation(request: Request, call_next):
        if (
            request.method == "GET"
            and request.url.path.startswith("/admin")
            and "text/html" in request.headers.get("accept", "")
            and index.is_file()
        ):
            return FileResponse(index)
        return await call_next(request)

    return admin_navigation
