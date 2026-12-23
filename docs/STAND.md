# Изолированный стенд без контейнеров

`mathlingo-backend/scripts/stand.sh` поднимает PostgreSQL, Redis, API и воркер на
`127.0.0.1` теми же командами, что `docker-compose.prod.yml` и `Dockerfile.prod`.
Нужен там, где нет Docker. Проверен только на Linux (нужны `setsid`, `ss`,
`rsync`, `curl`).

## Запуск

```bash
cd mathlingo-backend
export PY=/путь/к/venv/bin/python      # зависимости из requirements.txt
export REDIS_BIN=/путь/к/redis/src     # если redis-server не в PATH
export STAND_DIR=$HOME/mathlingo-stand # по умолчанию ${TMPDIR:-/tmp}/mathlingo-stand
scripts/stand.sh up        # status | logs | down
```

Порты: PostgreSQL 55432, Redis 56379, API 18000. Секреты стенда генерируются при
первом запуске в `$STAND_DIR/secrets.env` (права 600). Код копируется в
`$STAND_DIR/backend` без `.env`, поэтому рабочий `DATABASE_URL` стенду недоступен.

`up` не перезапускает уже живые процессы: после правки кода выполните `down`, затем
`up`. `FRONTEND_DIST=/путь/к/dist` добавляет раздачу собранного фронтенда.

## Учебный набор пилота

```bash
scripts/stand.sh up
scripts/stand.sh pilot    # навыки, задания, диагностика и группы; повтор ничего не добавляет
```

Состав набора и путь ученика — в [ADAPTIVE_LEARNING.md](ADAPTIVE_LEARNING.md). Карточка
пилота появляется на дашборде только после включения флага `adaptive_learning` в админке
и при собранном фронтенде (`FRONTEND_DIST`). Браузерные проверки пути — `pilot-flow.cjs` и `pilot-mechanics.cjs`
из `mathlingo-frontend/tests/e2e/README.md`.
 Второй стенд на чистой
базе поднимается рядом: задайте другие `STAND_DIR`, `PG_PORT`, `REDIS_PORT`, `API_PORT`
(те же переменные нужны и для `down`).

## Отличия от продакшена

* Нет контейнерной изоляции: отдельного пользователя, `cap_drop`, лимитов памяти.
* Версии Python, Redis и PostgreSQL — те, что стоят на машине.
* TLS и обратного прокси нет; cookie помечены `Secure`, поэтому браузер по `http`
  сохранит их только на `localhost`/`127.0.0.1` (и не каждый браузер).

## Отказ Redis

Проверять нужно оба режима — они ведут себя по-разному:

```bash
$REDIS_BIN/redis-cli -p 56379 shutdown                    # выключен
kill -STOP "$(cat $STAND_DIR/run/redis.pid)"              # завис
kill -CONT "$(cat $STAND_DIR/run/redis.pid)"              # ожил
```

Замер 2026-12-21, `REDIS_TIMEOUT_S` по умолчанию (2 с), 2 процесса API:

| Запрос | Выключен | Завис |
|---|---|---|
| `GET /healthz` | 200, 0.02 с | 200, 2 с |
| `GET /readyz` | 503, 0.01 с | 503, 2 с |
| вход, `/api/me`, изменения | 500, 0.01 с | 500, 2–4 с |
| `worker --health` | код 1, 0.2 с | код 1, 2.3 с |
| 20 параллельных `/healthz` | до 0.03 с | до 2.1 с |
| `/healthz` во время 150 входов или изменений | — | до 2.1 с |

`/healthz` при зависшем Redis ждёт свою метрику не чаще раза в 10 с (после сбоя
метрики пишутся в память процесса).

Защита при отказе не открывается: вход и изменения отклоняются. После
восстановления API и воркер продолжают работу без перезапуска.

## Резервная копия

Команды — в [BACKUP_RESTORE.md](BACKUP_RESTORE.md); ключ стенда
`BACKUP_ENCRYPTION_KEY` лежит в `secrets.env`, цель восстановления создаётся так:

```bash
psql -h $STAND_DIR/run -p 55432 -U postgres \
    -c "create database mathlingo_restore_test owner mathlingo"
```
