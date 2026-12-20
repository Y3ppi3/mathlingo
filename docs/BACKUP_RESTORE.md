# Резервное копирование и проверка восстановления

Утилита: `mathlingo-backend/scripts/backup.py` (без новых зависимостей — `cryptography`
уже есть; нужны клиентские программы PostgreSQL `pg_dump`, `pg_restore`, `psql`).

```mermaid
flowchart LR
    DB[("рабочая база<br/>DATABASE_URL")] -->|"pg_dump -Fc (только чтение)"| C["create"]
    C -->|"AES-256-GCM, ключ BACKUP_ENCRYPTION_KEY"| F["mathlingo_YYYYMMDDTHHMMSSZ.dump.enc<br/>+ .json (sha256, версия pg_dump)"]
    F --> V["verify: sha256 + расшифровка + pg_restore --list"]
    F --> R["restore → ОТДЕЛЬНАЯ пустая база *restore*"]
    R --> L["restore-results.jsonl<br/>(время, таблицы, ревизия, число строк)"]
    F --> P["prune: только свои файлы, по умолчанию dry-run"]
```

## Команды

```bash
cd mathlingo-backend
export DATABASE_URL=postgresql://…           # источник (только чтение)
export BACKUP_ENCRYPTION_KEY=…               # base64 от 32 байт, см. «Ключ»
export PG_BIN=/opt/homebrew/opt/postgresql@17/bin   # если pg_dump не в PATH

python scripts/backup.py create --out ~/mathlingo-backups --encrypt
python scripts/backup.py verify ~/mathlingo-backups/mathlingo_<время>.dump.enc
createdb mathlingo_restore_test              # отдельная пустая база (локально!)
python scripts/backup.py restore ~/mathlingo-backups/mathlingo_<время>.dump.enc \
    --target-url postgresql://localhost/mathlingo_restore_test
python scripts/backup.py prune ~/mathlingo-backups --keep 7 --max-age-days 30          # показать
python scripts/backup.py prune ~/mathlingo-backups --keep 7 --max-age-days 30 --apply  # удалить
```

## Что гарантирует код (а не только этот документ)

| Правило | Как обеспечено | Тест |
|---|---|---|
| не восстанавливать в рабочую базу | отказ, если хост/порт/имя цели совпадают с `DATABASE_URL`, если совпадает имя базы, если в имени нет `restore` | `test_restore_refuses_active_or_ambiguous_target` (5 вариантов) |
| не перезаписывать данные | отказ, если в цели есть пользовательские объекты (таблицы, представления, последовательности, функции, типы в `public`) | `test_failed_restore_leaves_target_empty_and_retry_succeeds` |
| восстановление атомарно | `pg_restore --exit-on-error --single-transaction`: ошибка в любом месте (в т. ч. при построении индексов после загрузки данных) откатывает всё — цель остаётся пустой, повторная попытка в ту же базу возможна; в журнал пишется `target_objects_after_failure` | тот же тест (отдельные временные базы PostgreSQL): контрольный `pg_restore` без `--single-transaction` на той же копии оставляет таблицы с данными, с ним — 0 объектов; повтор исправной копией проходит |
| не удалять чужие файлы | `prune` трогает только `mathlingo_<время>.dump[.enc]` и их `.json`; без `--apply` ничего не удаляет; самая свежая копия остаётся всегда | `test_prune_only_own_files_and_never_the_newest` |
| целостность | sha256 в манифесте; AES-GCM с номером блока и признаком последнего в AAD — подмена, перестановка и обрезка обнаруживаются | `test_encryption_roundtrip_and_tamper_detection` |
| отдельный ключ | ключ должен быть 32 байта и не совпадать с `SECRET_KEY` / `AI_SECRETS_KEYS` | `test_key_must_be_separate_and_valid` |
| права | каталог `0700`, файлы `0600` | — |
| не в Git | `.gitignore`: `backups/`, `mathlingo_*.dump*`, `restore-results.jsonl` | `git check-ignore` |

## Проверено (локально, PostgreSQL 17.12, синтетические данные)

База `migtest` после `alembic upgrade head` с тестовыми заказами — **не рабочая база и
не данные учеников**. `create --encrypt` → 206 КБ, `verify` → 58 записей данных таблиц;
`restore` в рабочую базу → отказ (код 2); `restore` в пустую `mathlingo_restore_test` →
58 таблиц, ревизия `e1a2b3c4d5f6` и число строк совпадают с источником, результат записан
в `restore-results.jsonl`; повторный `restore` в непустую базу → отказ; копия с изменённым
байтом → «контрольная сумма не совпадает». С реальной базой Render/Neon утилита
**не запускалась** (доступа к production нет и не должно быть).

Автотест атомарности (`tests/test_backup_restore_pg.py`, нужен `TEST_DATABASE_URL` и
клиент PostgreSQL в `PATH` или `PG_BIN`): все базы — временные, создаются и удаляются
тестом. Сбой вызывается индексом по функции, которая на одной строке делит на ноль: индекс
строится в post-data, когда таблицы и данные уже восстановлены, — то есть ошибка
действительно «посередине». Ограничение `--single-transaction`: восстановление идёт одной
транзакцией, поэтому `--jobs` с ним несовместим (утилита параллельность не использует).

## Ключ

* Сгенерировать: `python -c "import os,base64; print(base64.b64encode(os.urandom(32)).decode())"`.
* Хранить **отдельно от копий** (менеджер паролей владельца) и отдельно от
  `AI_SECRETS_KEYS`. Потеря ключа = потеря всех зашифрованных копий.
* Копия содержит зашифрованные секреты AI (`ai_connection_secrets`): для их
  расшифровки после восстановления нужен ещё и `AI_SECRETS_KEYS` той же версии.
  Без него база восстановится, но подключения AI придётся заново ввести.
* Смена ключа: новые копии — новым ключом; старые остаются читаемыми старым ключом
  (храните его, пока живут старые копии).

## Хранение и сроки

* По умолчанию `prune --keep 7` (переменная `BACKUP_KEEP`); `--max-age-days` — дополнительно
  не удалять копии моложе N дней. Политику выбирает владелец (рекомендация: 7 ежедневных
  + 4 еженедельных, хранить вне машины, на которой работает база).
* Копии — персональные данные учеников: только зашифрованными, только на носителях
  владельца, без публичных ссылок.

## Ограничения хостинга

* Render (бесплатный тариф) и Neon/иной провайдер базы имеют собственные условия
  восстановления на момент времени — **владельцу проверить их по документации своего
  тарифа**; эта утилита — независимая логическая копия, а не замена им.
* Версия `pg_dump` должна быть не старше основной версии сервера (проверка
  `pg_dump --version` записывается в манифест). В образе приложения клиента PostgreSQL
  нет — копия делается с машины владельца или из отдельного контейнера `postgres:17`.
* Автоматического расписания нет (cron/launchd — решение владельца). Пример для cron:
  `0 3 * * * cd …/mathlingo-backend && python scripts/backup.py create --out ~/mathlingo-backups --encrypt && python scripts/backup.py prune ~/mathlingo-backups --apply`.

## Действия владельца

1. Сгенерировать и сохранить `BACKUP_ENCRYPTION_KEY`.
2. Установить клиент PostgreSQL версии сервера (`brew install postgresql@17`).
3. Сделать первую копию и **проверку восстановления в локальную базу** по командам выше.
4. Настроить расписание и место хранения; раз в месяц — `restore` в отдельную базу.
