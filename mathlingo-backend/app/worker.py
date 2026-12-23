"""
Фоновый воркер Content Studio (docs/AI_CONTENT_STUDIO.md).

    python -m app.worker            # цикл
    python -m app.worker --once     # обработать одно задание и выйти

Очередь — таблица ai_generation_items (без второй системы очередей).
Захват задания — условный UPDATE (pending или истёкшая аренда → processing),
поэтому несколько воркеров не обработают одно задание дважды; упавший
воркер оставляет аренду, по истечении которой задание подхватит другой.
После MAX_ATTEMPTS попыток задание помечается failed_generation.
Публикации нет: воркер доводит задание максимум до черновика Task(draft).

Отмена: pending отменяется сразу (API), для processing ставится
cancel_requested — воркер передаёт в шлюз событие отмены (проверяется перед
каждой попыткой и шагом fallback) и не создаёт черновик. Запрос, уже
отправленный провайдеру, не прерывается: его стоимость списывается.

Остановка (SIGTERM/SIGINT): текущее задание дорабатывается, новое не
берётся. Время на это — stop_grace_period в compose (≥ total_deadline_s шлюза).

Схема БД (app/services/schema_state.py). Обработка начинается только при
совпадении ревизии БД с головой миграций в коде. Воркер миграции НЕ применяет.
  * БД недоступна — ждёт с нарастающей паузой (до 30 с), сколько потребуется:
    временный сбой не должен останавливать сервис.
  * Схема несовместима (отстаёт/новее кода/не инициализирована) — одно понятное
    сообщение с командой исправления, повторные проверки каждые
    SCHEMA_RECHECK_S, напоминание в лог не чаще раза в минуту; через
    WORKER_SCHEMA_WAIT_S (по умолчанию 600 с) — выход с кодом 3.
  * Ошибка схемы посреди работы (ProgrammingError: нет колонки/таблицы) —
    снова проверка схемы вместо бесконечного повтора одного и того же запроса.
Сигнал в Redis содержит state: starting | db_unavailable | schema_mismatch |
queue_error | ready. «Жив» ≠ «может обрабатывать очередь»: --health и «Система»
считают работоспособным только воркер в состоянии ready. Совпадения ревизии
Alembic для ready недостаточно (схему могли изменить в обход миграций): ready
выставляется только после успешного запроса к очереди — даже если она пуста.
Ошибка запроса при совпадающей ревизии — queue_error до следующего успеха.

Коды выхода: 0 — норма (в т. ч. --once на пустой очереди); 1 — неожиданная
ошибка; 2 — БД недоступна (--once); 3 — несовместимая схема.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import signal
import socket
import threading
import time
import uuid
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy import or_, update
from sqlalchemy.exc import DBAPIError, DisconnectionError, InterfaceError, OperationalError, ProgrammingError
from sqlalchemy.orm import Session, sessionmaker

from app.models import AIGenerationItem, AIGenerationOrder

logger = logging.getLogger("mathlingo.worker")
LEASE_S = 180
HEARTBEAT_KEY = "worker:content:heartbeat"     # последний сигнал любого воркера (совместимость)
WORKERS_KEY = "worker:content:workers"         # hash: id воркера → JSON состояния
HEARTBEAT_TTL_S = 120
HEARTBEAT_EVERY_S = 20
WORKER_ID = f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:6]}"
SCHEMA_RECHECK_S = 10
BACKOFF_MAX_S = 30
LOG_EVERY_S = 60
EXIT_OK, EXIT_ERROR, EXIT_DB_UNAVAILABLE, EXIT_SCHEMA = 0, 1, 2, 3
_stop = False
_state = {"started_at": time.time(), "processed": 0, "failed": 0, "item_id": None,
          "state": "starting", "detail": None}


def _heartbeat() -> None:
    try:
        from app.services import cache
        now = time.time()
        client = cache.get_client()
        client.set(HEARTBEAT_KEY, str(now), ex=600)
        client.hset(WORKERS_KEY, WORKER_ID, json.dumps({**_state, "ts": now, "stopping": _stop}))
        client.expire(WORKERS_KEY, 3600)
    except Exception:
        pass


def _unregister() -> None:
    try:
        from app.services import cache
        cache.get_client().hdel(WORKERS_KEY, WORKER_ID)
    except Exception:
        pass


def workers_snapshot(now: Optional[float] = None) -> list:
    """Воркеры с сигналом моложе HEARTBEAT_TTL_S (для «Системы»). Без Redis — пусто."""
    from app.services import cache
    now = now or time.time()
    out = []
    try:
        raw = cache.get_client().hgetall(WORKERS_KEY) or {}
    except Exception:
        return out
    for wid, val in raw.items():
        try:
            st = json.loads(val)
        except (TypeError, ValueError):
            continue
        age = now - float(st.get("ts", 0))
        if age <= HEARTBEAT_TTL_S:
            out.append({"id": wid, "age_s": int(age), "item_id": st.get("item_id"),
                        "processed": st.get("processed", 0), "failed": st.get("failed", 0),
                        "stopping": bool(st.get("stopping")), "uptime_s": int(now - float(st.get("started_at", now))),
                        # Сигнал версии до проверки схемы (без state) — «unknown»: такой
                        # процесс «жив», но о готовности не сообщает (именно так выглядел
                        # инцидент) — не считаем его готовым, пока его не перезапустят.
                        "state": st.get("state") or "unknown", "detail": st.get("detail")})
    return sorted(out, key=lambda w: w["id"])


def claim_next(db: Session, now: Optional[datetime] = None) -> Optional[AIGenerationItem]:
    now = now or datetime.utcnow()
    # Отмена запрошена, а воркер упал посреди задания (аренда истекла) —
    # подхватывать не нужно: задание отменяется.
    db.execute(update(AIGenerationItem)
               .where(AIGenerationItem.status == "processing", AIGenerationItem.cancel_requested.is_(True),
                      AIGenerationItem.locked_until < now)
               .values(status="cancelled", failure_reason="Отменено администратором", locked_until=None,
                       finished_at=now)
               .execution_options(synchronize_session=False))
    db.commit()
    candidates = (db.query(AIGenerationItem.id)
                  .join(AIGenerationOrder, AIGenerationOrder.id == AIGenerationItem.order_id)
                  .filter(AIGenerationOrder.provider == "gateway")
                  .filter(AIGenerationItem.cancel_requested.is_(False))
                  .filter(or_(AIGenerationItem.status == "pending",
                              (AIGenerationItem.status == "processing") & (AIGenerationItem.locked_until < now)))
                  .order_by(AIGenerationItem.id).limit(10).all())
    for (item_id,) in candidates:
        res = db.execute(
            update(AIGenerationItem)
            .where(AIGenerationItem.id == item_id)
            .where(or_(AIGenerationItem.status == "pending",
                       (AIGenerationItem.status == "processing") & (AIGenerationItem.locked_until < now)))
            .where(AIGenerationItem.cancel_requested.is_(False))
            .values(status="processing", locked_until=now + timedelta(seconds=LEASE_S),
                    attempts=AIGenerationItem.attempts + 1, locked_by=WORKER_ID, started_at=now)
            .execution_options(synchronize_session=False))
        db.commit()
        if res.rowcount == 1:
            return db.get(AIGenerationItem, item_id)
    return None


def _finish_order(db: Session, order: AIGenerationOrder) -> None:
    open_items = db.query(AIGenerationItem).filter(AIGenerationItem.order_id == order.id,
                                                   AIGenerationItem.status.in_(("pending", "processing"))).count()
    if open_items == 0 and order.status not in ("completed", "cancelled"):
        order.status = "completed"
        order.finished_at = datetime.utcnow()
        db.commit()


class DbCancelEvent(threading.Event):
    """Событие отмены, которое при проверке смотрит флаг cancel_requested в БД
    (отдельной короткой сессией). Шлюз проверяет его перед каждой попыткой и
    шагом fallback — отмена срабатывает и во время повторов, и при переключении
    на резервную модель. Сбой БД при проверке не считается отменой."""

    def __init__(self, bind, item_id: int):
        super().__init__()
        self._factory = sessionmaker(bind=bind)
        self._item_id = item_id

    def is_set(self) -> bool:  # noqa: D401
        if super().is_set():
            return True
        try:
            with self._factory() as s:
                flag = s.query(AIGenerationItem.cancel_requested).filter(AIGenerationItem.id == self._item_id).scalar()
        except Exception:
            return False
        if flag:
            self.set()
        return bool(flag)


def _cancelled_now(db: Session, item_id: int) -> bool:
    return bool(db.query(AIGenerationItem.cancel_requested).filter(AIGenerationItem.id == item_id).scalar())


def process_once(db: Session, gateway=None) -> bool:
    """Обработать одно задание. False — очередь пуста."""
    from app.ai.gateway import Gateway
    from app.services import ai_pipeline
    from app.services.ai_provider import GatewayAIProvider

    _heartbeat()
    item = claim_next(db)
    # Запрос к очереди выполнен — только теперь воркер действительно готов.
    _set_state("ready")
    if item is None:
        return False
    _state["item_id"] = item.id
    # Один request id на задание: связывает лог воркера и журнал запросов к AI.
    from app.services import observability
    observability.request_id_var.set(f"worker-item-{item.id}-{uuid.uuid4().hex[:8]}")
    _heartbeat()
    order = item.order
    if order.status == "queued":
        order.status = "processing"
        db.commit()
    if item.attempts > AIGenerationItem.MAX_ATTEMPTS:
        item.status, item.failure_reason, item.locked_until = "failed_generation", "Превышено число попыток", None
        item.finished_at = datetime.utcnow()
        db.commit()
        _state["failed"] += 1
    else:
        cancel = DbCancelEvent(db.get_bind(), item.id)
        provider = GatewayAIProvider(db, gateway or Gateway(), order, order.requested_by_admin_id, cancel=cancel)
        try:
            ai_pipeline.process_item(db, order, item, provider)
        except Exception as e:  # стадия упала неожиданно — не держим аренду до истечения
            db.rollback()
            logger.exception("content_worker item=%s failed", item.id)
            item = db.get(AIGenerationItem, item.id)
            item.status = "pending" if item.attempts < AIGenerationItem.MAX_ATTEMPTS else "failed_generation"
            item.failure_reason = f"Внутренняя ошибка обработки ({type(e).__name__}); подробности — в логе воркера"
        db.refresh(item)
        if item.task_id is None and (cancel.is_set() or _cancelled_now(db, item.id)):
            item.status, item.failure_reason = "cancelled", "Отменено администратором"
        item.locked_until = None
        if item.status != "pending":
            item.finished_at = datetime.utcnow()
        db.commit()
        if item.status == "ready":
            _state["processed"] += 1
        elif item.status.startswith("failed"):
            _state["failed"] += 1
    _state["item_id"] = None
    _heartbeat()
    _finish_order(db, order)
    observability.request_id_var.set(None)
    return True


def host_ready(snapshot: list, host: Optional[str] = None) -> bool:
    """Для HEALTHCHECK: на этом хосте есть воркер со свежим сигналом и state=ready."""
    prefix = (host or socket.gethostname()) + ":"
    return any(w["id"].startswith(prefix) and w.get("state") == "ready" for w in snapshot)


def _set_state(state: str, detail: Optional[str] = None) -> None:
    changed = _state.get("state") != state or _state.get("detail") != detail
    _state["state"], _state["detail"] = state, detail
    if changed:
        _heartbeat()


def is_transient_db_error(exc: BaseException) -> bool:
    """Сбой связи с БД (а не ошибка запроса): сеть, перезапуск, исчерпание соединений."""
    if isinstance(exc, (OperationalError, InterfaceError, DisconnectionError)):
        return True
    return isinstance(exc, DBAPIError) and bool(getattr(exc, "connection_invalidated", False))


class _Throttle:
    """Не чаще одного сообщения в LOG_EVERY_S; считает подавленные."""

    def __init__(self, every: float = LOG_EVERY_S, clock=time.monotonic):
        self.every, self.clock, self.last, self.suppressed = every, clock, None, 0

    def ready(self) -> bool:
        now = self.clock()
        if self.last is None or now - self.last >= self.every:
            self.last = now
            return True
        self.suppressed += 1
        return False

    def reset(self) -> None:
        self.last, self.suppressed = None, 0


def _sleep(seconds: float, sleep=time.sleep) -> None:
    """Пауза, которую SIGTERM прерывает за ≤0,2 с. Подставной sleep (тесты) — один вызов."""
    if sleep is not time.sleep:
        sleep(seconds)
        return
    end = time.monotonic() + seconds
    while not _stop and time.monotonic() < end:
        time.sleep(min(0.2, max(0.0, end - time.monotonic())))


def wait_for_schema(engine, *, once: bool = False, max_wait_s: Optional[float] = None,
                    sleep=time.sleep, clock=time.monotonic) -> int:
    """Дождаться совместимой схемы. EXIT_OK — можно работать; иначе код выхода.

    once=True — ровно одна проверка (для --once и проверок развёртывания)."""
    from app.services import schema_state
    if max_wait_s is None:
        try:
            max_wait_s = max(0.0, float(os.getenv("WORKER_SCHEMA_WAIT_S", "600")))
        except ValueError:
            logger.warning("content_worker: WORKER_SCHEMA_WAIT_S не число — используется 600 с")
            max_wait_s = 600.0
    db_log, schema_log = _Throttle(clock=clock), _Throttle(clock=clock)
    backoff, mismatch_since, attempts = 1.0, None, 0
    while not _stop:
        try:
            st = schema_state.check(engine)
        except Exception as e:  # noqa: BLE001 — классифицируем ниже
            if not is_transient_db_error(e):
                _set_state("db_unavailable", type(e).__name__)
                if once:
                    logger.exception("content_worker: неожиданная ошибка проверки схемы")
                    return EXIT_ERROR
                if db_log.ready():
                    logger.exception("content_worker: неожиданная ошибка проверки схемы, повтор через %.0f с", backoff)
            else:
                _set_state("db_unavailable", "нет соединения с БД")
                if once:
                    logger.error("content_worker: БД недоступна (%s)", type(e).__name__)
                    return EXIT_DB_UNAVAILABLE
                if db_log.ready():
                    logger.warning("content_worker: БД недоступна (%s), повтор через %.0f с%s", type(e).__name__, backoff,
                                   f"; подавлено сообщений: {db_log.suppressed}" if db_log.suppressed else "")
            _sleep(backoff, sleep)
            backoff = min(backoff * 2, BACKOFF_MAX_S)
            continue
        backoff = 1.0
        if db_log.last is not None:
            logger.info("content_worker: соединение с БД восстановлено")
            db_log.reset()
        if st.ok:
            if mismatch_since is not None:
                logger.info("content_worker: схема стала совместимой после %d проверок", attempts)
            # Ревизия совпала, но это ещё не готовность: ready — после запроса к очереди.
            if _state.get("state") != "queue_error":
                _set_state("starting", "ревизия схемы совпадает; проверка очереди")
            return EXIT_OK
        attempts += 1
        mismatch_since = mismatch_since if mismatch_since is not None else clock()
        _set_state("schema_mismatch", st.describe())
        if schema_log.ready():
            logger.error("content_worker: обработка не начата — %s", st.describe())
        if once:
            return EXIT_SCHEMA
        if clock() - mismatch_since >= max_wait_s:
            logger.error("content_worker: схема несовместима дольше %.0f с (%d проверок) — выход с кодом %d. %s",
                         max_wait_s, attempts, EXIT_SCHEMA, st.describe())
            return EXIT_SCHEMA
        _sleep(SCHEMA_RECHECK_S, sleep)
    return EXIT_OK


def _queue_error_detail(e: BaseException, revision_ok: bool = False) -> str:
    """Без текста исключения: в нём могут быть SQL и данные. Подробности — в логе."""
    orig = getattr(e, "orig", None)
    kind = type(e).__name__ + (f" ({type(orig).__name__})" if orig is not None else "")
    tail = "; ревизия Alembic совпадает с кодом — сверьте схему с миграциями" if revision_ok else ""
    return f"запрос к очереди не выполнен: {kind}{tail}"


def run_once(engine=None, session_factory=None, gateway=None) -> int:
    """`--once`: одна проверка схемы и одно задание. Код выхода — см. модуль."""
    from app import database
    engine = engine or database.engine
    factory = session_factory or database.SessionLocal
    code = wait_for_schema(engine, once=True)
    if code != EXIT_OK:
        return code
    try:
        with factory() as db:
            worked = process_once(db, gateway)
    except Exception as e:  # noqa: BLE001
        if is_transient_db_error(e):
            logger.error("content_worker --once: БД недоступна (%s)", type(e).__name__)
            return EXIT_DB_UNAVAILABLE
        logger.exception("content_worker --once: ошибка")
        return EXIT_ERROR
    logger.info("content_worker --once: %s", "задание обработано" if worked else "очередь пуста")
    return EXIT_OK


def run_loop(engine, session_factory, idle: float = 3.0, gateway=None, sleep=time.sleep, clock=time.monotonic) -> int:
    """Основной цикл. Возвращает код выхода (EXIT_SCHEMA — схема так и не стала совместимой)."""
    code = wait_for_schema(engine, sleep=sleep, clock=clock)
    if code != EXIT_OK:
        return code
    err_log = _Throttle()
    backoff = 1.0
    while not _stop:
        try:
            with session_factory() as db:
                worked = process_once(db, gateway)
            if err_log.last is not None:
                logger.info("content_worker: обработка восстановлена")
                err_log.reset()
            backoff = 1.0
        except Exception as e:  # noqa: BLE001
            worked = False
            if is_transient_db_error(e):
                _set_state("db_unavailable", "нет соединения с БД")
                if err_log.ready():
                    logger.warning("content_worker: БД недоступна (%s), повтор через %.0f с", type(e).__name__, backoff)
            elif isinstance(e, ProgrammingError):
                # Чаще всего — схема поменялась под работающим воркером.
                logger.error("content_worker: ошибка SQL (%s) — проверяю схему", type(e.orig).__name__ if e.orig else "?")
                code = wait_for_schema(engine, sleep=sleep, clock=clock)
                if code != EXIT_OK:
                    return code
                # Ревизия совпадает, а запрос не выполняется: схема разошлась с
                # миграциями (правка в обход Alembic, stamp) или ошибка в коде.
                _set_state("queue_error", _queue_error_detail(e, revision_ok=True))
                if err_log.ready():
                    logger.exception("content_worker: ошибка SQL при совпадающей ревизии схемы — "
                                     "очередь не обрабатывается; сверьте схему с миграциями")
            else:
                _set_state("queue_error", _queue_error_detail(e))
                if err_log.ready():
                    logger.exception("content_worker: ошибка цикла")
            _sleep(backoff, sleep)
            backoff = min(backoff * 2, BACKOFF_MAX_S)
            continue
        if not worked:
            _heartbeat()
            # Короткие паузы: SIGTERM в простое завершает воркер быстро.
            _sleep(idle, sleep)
    return EXIT_OK


def main() -> None:
    from app.database import SessionLocal, engine
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--idle", type=float, default=3.0)
    parser.add_argument("--health", action="store_true",
                        help="проверка для HEALTHCHECK контейнера: 0 — воркер этого хоста готов обрабатывать очередь")
    parser.add_argument("--check-schema", action="store_true",
                        help="только проверить совместимость схемы: 0 — да, 2 — БД недоступна, 3 — нет")
    args = parser.parse_args()
    if args.health:
        raise SystemExit(0 if host_ready(workers_snapshot()) else 1)
    logging.basicConfig(level=logging.INFO)
    from app.services import observability
    observability.configure_logging(os.getenv("LOG_FORMAT", "text"))
    if args.check_schema:
        raise SystemExit(wait_for_schema(engine, once=True))
    if args.once:
        raise SystemExit(run_once(engine, SessionLocal))

    def stop(*_):
        global _stop
        _stop = True
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    logger.info("content_worker started id=%s", WORKER_ID)

    def beat():  # сигнал жизни и во время долгого запроса к модели
        while not _stop:
            _heartbeat()
            time.sleep(HEARTBEAT_EVERY_S)
    threading.Thread(target=beat, daemon=True, name="worker-heartbeat").start()
    code = EXIT_OK
    try:
        code = run_loop(engine, SessionLocal, idle=args.idle)
    finally:
        _unregister()
        logger.info("content_worker stopped id=%s code=%d", WORKER_ID, code)
    raise SystemExit(code)


if __name__ == "__main__":
    main()
