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

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

# Префиксы, за которыми стоит API. Всё, что начинается с них, до SPA дойти не
# должно: несуществующий эндпоинт обязан вернуть 404, а не страницу приложения,
# иначе клиент получит HTML там, где ждёт JSON, и упадёт с невнятной ошибкой.
API_PREFIXES = ("api", "admin", "gamification", "docs", "redoc", "openapi.json")


def _is_api_path(path: str) -> bool:
    head = path.lstrip("/").split("/", 1)[0]
    return head in API_PREFIXES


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

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        if _is_api_path(full_path):
            raise HTTPException(status_code=404, detail="Not Found")

        # Отдельные файлы из корня сборки (favicon, robots.txt, картинки).
        candidate = (dist_dir / full_path).resolve()
        if full_path and dist_dir.resolve() in candidate.parents and candidate.is_file():
            return FileResponse(candidate)

        # Всё остальное — маршруты React Router (/dashboard, /games/...).
        # Без этого прямой заход по ссылке или F5 давали бы 404.
        return FileResponse(index)

    return True
