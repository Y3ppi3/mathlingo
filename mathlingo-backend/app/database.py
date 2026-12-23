import os
from sqlalchemy import create_engine
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
from dotenv import load_dotenv

load_dotenv()

# Берем URL БД из переменных окружения или указываем вручную
DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise ValueError("X Ошибка: DATABASE_URL не найден в .env!")

# pool_pre_ping — проверка "протухшего" соединения перед выдачей из пула
# (например, после простоя дольше wait_timeout на стороне Postgres);
# без него первый запрос на таком соединении падал бы с ошибкой вместо
# прозрачного переподключения. pool_size/max_overflow специфичны для
# QueuePool (реальная БД) — SQLite в тестах использует SingletonThreadPool,
# который эти аргументы не принимает, поэтому применяем только для
# не-SQLite URL (R4).
#
# Размер пула вынесен в переменные окружения: под нагрузкой его подбирают
# по числу воркеров и max_connections у Postgres, а не правкой кода. Общий
# потолок соединений одного процесса = DB_POOL_SIZE + DB_MAX_OVERFLOW; при
# N воркерах Postgres должен выдержать N * этот потолок.
POOL_SIZE = int(os.getenv("DB_POOL_SIZE", "10"))
MAX_OVERFLOW = int(os.getenv("DB_MAX_OVERFLOW", "20"))

# Сколько соединений максимум может занять ОДИН процесс приложения. Число
# нужно снаружи: по нему выставляется размер пула потоков (см. main.py), иначе
# потоков оказывается больше, чем соединений, и лишние молча ждут в очереди.
MAX_DB_CONNECTIONS = POOL_SIZE + MAX_OVERFLOW

# hide_parameters: значения параметров SQL не попадают в тексты исключений и
# логи (там бывают email, хэши, токены сброса). Локально оставлены для отладки.
_APP_ENV = os.getenv("APP_ENV", "production").strip().lower()
engine_kwargs = {"pool_pre_ping": True, "pool_recycle": 1800,
                 "hide_parameters": _APP_ENV not in {"local", "dev", "development"}}
if not DATABASE_URL.startswith("sqlite"):
    # pool_timeout=10 вместо стандартных 30 секунд: если пул исчерпан, лучше
    # быстро ответить ошибкой, чем держать клиента полминуты в ожидании —
    # за это время он всё равно отвалится по таймауту, а соединение будет
    # занято. Быстрый отказ ещё и заметен в мониторинге, в отличие от
    # медленного ответа.
    engine_kwargs.update(
        pool_size=POOL_SIZE,
        max_overflow=MAX_OVERFLOW,
        pool_timeout=10,
    )

# Создаем движок SQLAlchemy
engine = create_engine(DATABASE_URL, **engine_kwargs)

# Создаем фабрику сессий
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Базовый класс для моделей
Base = declarative_base()

# Функция для получения сессии БД
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
