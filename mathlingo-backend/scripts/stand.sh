#!/usr/bin/env bash
# Изолированный стенд MathLingo без контейнеров: PostgreSQL, Redis, API и воркер —
# те же команды, что в docker-compose.prod.yml / Dockerfile.prod (docs/STAND.md).
# Всё слушает только 127.0.0.1; данные, логи и секреты — в STAND_DIR.
# Код запускается из КОПИИ бэкенда без .env: рабочий DATABASE_URL недостижим.
#
#   scripts/stand.sh up | down | status | logs | pilot
#
# Переменные (все необязательные):
#   STAND_DIR     каталог стенда (по умолчанию ${TMPDIR:-/tmp}/mathlingo-stand)
#   PY            интерпретатор с зависимостями backend (python3)
#   PGBIN         каталог с initdb и pg_ctl
#   REDIS_BIN     каталог с redis-server и redis-cli
#   FRONTEND_DIST собранный фронтенд; без него поднимается только API
#   PG_PORT, REDIS_PORT, API_PORT  (55432, 56379, 18000)
# Проверен на Linux (нужны setsid, ss, rsync, curl).
set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
ST="${STAND_DIR:-${TMPDIR:-/tmp}/mathlingo-stand}"
PY="${PY:-python3}"
PGBIN="${PGBIN:-$(pg_config --bindir 2>/dev/null || echo /usr/lib/postgresql/17/bin)}"
REDIS_BIN="${REDIS_BIN:-$(dirname "$(command -v redis-server || echo /usr/bin/redis-server)")}"
PG_PORT="${PG_PORT:-55432}" REDIS_PORT="${REDIS_PORT:-56379}" API_PORT="${API_PORT:-18000}"

for tool in setsid ss rsync curl "$PGBIN/initdb" "$PGBIN/pg_ctl" "$REDIS_BIN/redis-server" "$REDIS_BIN/redis-cli"; do
    command -v "$tool" >/dev/null || { echo "не найдено: $tool (см. переменные в начале $0)"; exit 2; }
done
mkdir -p "$ST/run" "$ST/logs" "$ST/redis"
chmod 700 "$ST"

secrets() {   # генерируются один раз, не печатаются
    if [ ! -f "$ST/secrets.env" ]; then
        (umask 077; "$PY" - > "$ST/secrets.env" <<'EOF'
import base64, os, secrets
key = lambda: base64.b64encode(os.urandom(32)).decode()
print(f"PG_PASS={secrets.token_urlsafe(24)}")
print(f"SECRET_KEY={secrets.token_urlsafe(48)}")
print(f"DEMO_PASSWORD={secrets.token_urlsafe(16)}")
print(f"AI_SECRETS_KEYS=v1:{key()}")
print(f"BACKUP_ENCRYPTION_KEY={key()}")
EOF
        )
    fi
    set -a; . "$ST/secrets.env"; set +a
}

app_env() {
    export APP_ENV=production PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
    export DATABASE_URL="postgresql://mathlingo:${PG_PASS}@127.0.0.1:${PG_PORT}/mathlingo"
    export REDIS_URL="redis://127.0.0.1:${REDIS_PORT}/0"
    export FRONTEND_BASE_URL="http://127.0.0.1:${API_PORT}" CORS_ORIGINS="http://127.0.0.1:${API_PORT}"
    export HSTS_ENABLED=false WEB_CONCURRENCY=2 DB_POOL_SIZE=5 DB_MAX_OVERFLOW=5
    export AI_ALLOW_MOCK_PROVIDER=true WORKER_SCHEMA_WAIT_S=600
}

sync_code() {
    rsync -a --delete --exclude '.env*' --exclude '__pycache__' --exclude '.pytest_cache' \
        --exclude 'tests' --exclude 'backups' --exclude '* 2.*' "$SRC/" "$ST/backend/"
}

pg_ctl_stand() {
    "$PGBIN/pg_ctl" -D "$ST/pg" -l "$ST/logs/postgres.log" -w \
        -o "-p $PG_PORT -k $ST/run -c listen_addresses=127.0.0.1" "$@"
}

pg_up() {
    if [ ! -f "$ST/pg/PG_VERSION" ]; then
        (umask 077; printf '%s\n' "$PG_PASS" > "$ST/run/pgpw")
        "$PGBIN/initdb" -D "$ST/pg" -U postgres --auth-local=trust --auth-host=scram-sha-256 \
            --pwfile="$ST/run/pgpw" -E UTF8 --locale=C.UTF-8 > "$ST/logs/initdb.log"
        rm -f "$ST/run/pgpw"
    fi
    pg_ctl_stand status >/dev/null 2>&1 || pg_ctl_stand start >/dev/null
    local psql=("$PGBIN/psql" -h "$ST/run" -p "$PG_PORT" -U postgres -qtA)
    if [ -z "$("${psql[@]}" -c "select 1 from pg_roles where rolname='mathlingo'")" ]; then
        # Пароль идёт через stdin, а не в аргументах: его не видно в списке процессов.
        "${psql[@]}" >/dev/null <<EOF
create role mathlingo login password '${PG_PASS}';
create database mathlingo owner mathlingo;
EOF
    fi
}

redis_up() {
    "$REDIS_BIN/redis-cli" -p "$REDIS_PORT" ping >/dev/null 2>&1 && return
    "$REDIS_BIN/redis-server" --port "$REDIS_PORT" --bind 127.0.0.1 --protected-mode yes \
        --dir "$ST/redis" --appendonly yes --daemonize yes \
        --pidfile "$ST/run/redis.pid" --logfile "$ST/logs/redis.log"
    for _ in $(seq 50); do "$REDIS_BIN/redis-cli" -p "$REDIS_PORT" ping >/dev/null 2>&1 && return; sleep 0.1; done
    echo "Redis не запустился (см. $ST/logs/redis.log)"; return 1
}

alive() { [ -f "$ST/run/$1.pid" ] && kill -0 "$(cat "$ST/run/$1.pid")" 2>/dev/null; }
port_free() { ! ss -ltn | grep -q ":$1 "; }

# Свой сеанс (setsid); pid пишет сам процесс перед exec — в файле ровно тот pid,
# что держит порт или очередь. exec в подоболочке: промежуточная копия скрипта не
# остаётся ждать процесс и не держит stdout вызывающего (`up | tail` завершается).
spawn() {
    local name=$1; shift
    rm -f "$ST/run/$name.pid"
    (cd "$ST/backend" && exec setsid bash -c 'echo $$ > "$0"; exec "$@"' "$ST/run/$name.pid" "$@") \
        > "$ST/logs/$name.log" 2>&1 < /dev/null &
    for _ in $(seq 50); do [ -s "$ST/run/$name.pid" ] && return; sleep 0.1; done
    echo "$name не запустился"; return 1
}

api_up() {
    alive api && return
    port_free "$API_PORT" || { echo "порт $API_PORT занят другим процессом — не запускаю"; return 1; }
    (cd "$ST/backend" && "$PY" -m alembic upgrade head > "$ST/logs/migrate.log" 2>&1)
    (cd "$ST/backend" && { "$PY" scripts/seed_demo.py > "$ST/logs/seed.log" 2>&1 || true; })
    spawn api "$PY" -m uvicorn main:app --host 127.0.0.1 --port "$API_PORT"
    for _ in $(seq 120); do curl -fs "http://127.0.0.1:$API_PORT/healthz" >/dev/null && return; sleep 0.5; done
    echo "API не ответил на /healthz (см. $ST/logs/api.log)"; return 1
}

worker_healthy() { (cd "$ST/backend" && "$PY" -m app.worker --health >/dev/null 2>&1); }

worker_up() {
    alive worker || spawn worker "$PY" -m app.worker
    for _ in $(seq 60); do worker_healthy && return; sleep 1; done
}

stop_pid() {   # SIGTERM, ждать до $2 с, затем SIGKILL
    alive "$1" || { rm -f "$ST/run/$1.pid"; return 0; }
    local pid; pid=$(cat "$ST/run/$1.pid")
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid"
    for _ in $(seq $(( $2 * 10 ))); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    if kill -0 "$pid" 2>/dev/null; then
        echo "$1 не остановился за $2 с — SIGKILL"
        kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid"
    fi
    rm -f "$ST/run/$1.pid"
}

check() {
    local ok=0 base="http://127.0.0.1:$API_PORT"
    printf 'postgres  '; "$PGBIN/pg_isready" -h 127.0.0.1 -p "$PG_PORT" -q && echo ready || { echo DOWN; ok=1; }
    printf 'redis     '; timeout 3 "$REDIS_BIN/redis-cli" -p "$REDIS_PORT" ping 2>/dev/null || { echo DOWN; ok=1; }
    printf 'healthz   '; curl -s -m 10 -o /dev/null -w '%{http_code}\n' "$base/healthz" || { echo DOWN; ok=1; }
    printf 'readyz    '; curl -s -m 10 -w ' %{http_code}\n' "$base/readyz" || { echo DOWN; ok=1; }
    printf 'worker    '; worker_healthy && echo ready || { echo "not ready"; ok=1; }
    printf 'schema    '; (cd "$ST/backend" 2>/dev/null && "$PY" -m alembic current 2>/dev/null | tail -1) || echo "?"
    return $ok
}

cmd="${1:-status}"
secrets; app_env
case "$cmd" in
    up)
        sync_code; pg_up; redis_up; api_up; worker_up; check ;;
    down)
        # Воркер дорабатывает текущее задание (дедлайн шлюза — до 300 с).
        stop_pid worker 330; stop_pid api 30
        "$REDIS_BIN/redis-cli" -p "$REDIS_PORT" shutdown >/dev/null 2>&1 || true
        [ -f "$ST/pg/PG_VERSION" ] && { pg_ctl_stand -m fast stop >/dev/null 2>&1 || true; }
        busy=""; for p in "$API_PORT" "$REDIS_PORT" "$PG_PORT"; do port_free "$p" || busy="$busy $p"; done
        [ -z "$busy" ] && echo "стенд остановлен, порты свободны" || { echo "заняты порты:$busy"; exit 1; } ;;
    pilot)
        # Учебный набор пилота: в базу стенда, повторный запуск ничего не добавляет.
        sync_code
        (cd "$ST/backend" && PGPASSWORD="$PG_PASS" "$PY" scripts/load_pilot_content.py --apply \
            --database-url "postgresql://mathlingo@127.0.0.1:${PG_PORT}/mathlingo") ;;
    status) check ;;
    logs) tail -n 20 "$ST"/logs/{api,worker,migrate}.log ;;
    *) echo "usage: $0 up|down|status|logs|pilot"; exit 2 ;;
esac
