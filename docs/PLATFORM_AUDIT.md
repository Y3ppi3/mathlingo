# Аудит платформы и журнал работ (декабрь 2026)

> Документ ведётся по ходу работы. Раздел «Журнал работ» в конце — рабочий:
> что сделано, что дальше, как воспроизвести окружение.

## Исходные результаты тестов (до изменений, 19.12.2026)

| Проверка | Результат |
|---|---|
| `pytest` (SQLite) | 604 passed |
| `pytest` на PostgreSQL 17 (`TEST_DATABASE_URL`) | 604 passed |
| `npx vitest run` | 1401 passed (51 файл) |
| `npx tsc -b` | без ошибок |
| `npx eslint .` | 0 ошибок, 9 предупреждений |
| `npm run build` | ок |

Ветка `security-audit-hardening`, рабочее дерево чистое (кроме неотслеживаемого
`mathlingo-frontend/src/assets/reference/`).

## Матрица состояния (исходная, до изменений)

Источник: чтение кода (file:line), прежние отчёты `docs/audit/*`, `docs/TEST_REPORT.md`.

| Область | Статус | Ключевые факты |
|---|---|---|
| Auth и RBAC | реализовано | роль из БД (`auth.py:243`), раздельные токены ученика/сотрудника, отзыв сессий; **нет MFA (SEC-019)**, нет API смены роли/деактивации сотрудника |
| CSRF, лимиты, cookies | реализовано | CSRF в Redis + Origin (`security.py:85`), лимиты входа/подсказок, Secure/SameSite=strict в prod |
| Админ-панель | частично | новые разделы на i18n; старые 19 панелей — ~570 строк русского текста без i18n |
| Интеграция LLM / GigaChat | **не реализовано** | в коде нет ни одного провайдера; GigaChat только в `docs/decisions/r2-ai-provider-decision.md` |
| AI-очередь контента | частично, требует рефакторинга | только `MockAIProvider`; заказ обрабатывается внутри HTTP-запроса; статус `failed` не ставится; шаблон промпта уходит без подстановки; `failure_reason=str(e)` |
| Квоты AI | частично | месячная квота на число заданий; гонка чтение-запись (`ai_quota.py:46`) |
| Чубзик | реализовано (детерминированный) | 4 уровня, защита от раскрытия ответа, только тренажёр экзамена |
| Репетиторы | реализовано | 29 эндпоинтов; N+1 в каталоге (`tutors.py:290`), нет лимита на повторные заявки |
| Лидерборд | реализовано; требует решения владельца | нет фильтра `is_active`; имена видны всем, отказаться нельзя (вопрос приватности несовершеннолетних) |
| Оплата | не реализовано (заглушка 503/501) | тарифов и ограничений нет |
| Уведомления | не реализовано | нет модели и центра |
| Обратная связь учеников | не реализовано | жалобы (`ContentFlag`) может оставить только сотрудник |
| Аналитика | реализовано (частично) | игры, качество AI-заданий, обзор; продуктовой и технической аналитики нет |
| Health и мониторинг | частично | `/healthz` без зависимостей; нет readiness, request id, метрик; Redis обязателен для CSRF |
| Логи | частично | текстовые; `create_engine` без `hide_parameters` — параметры SQL могут попасть в лог |
| CI | реализовано, без PostgreSQL | pytest на SQLite, pip-audit, bandit, vitest, build, gitleaks; e2e в CI не идут |
| Миграции | 33, одна голова `aa15a3bb0067` | цепочка целиком на PostgreSQL ранее BLOCKED (QA-003); новая миграция проверена |
| i18n | частично | 13 пространств имён; игры, репетиторы, лидерборд, старая админка — хардкод |
| Тема | **нестабильно** | инверсия во всём приложении: `.dark` включает светлый вид (`ThemeContext.tsx:25`, `public/theme-init.js`), а компоненты написаны в обычной схеме `bg-white dark:bg-gray-800` |
| Юридические страницы | не реализовано; требует решения владельца | нет privacy/terms/offer; cookie-модалка прямо это говорит |
| Email | не реализовано в prod | только Mock/Unconfigured — сброс пароля в prod не работает |
| Бэкапы | не реализовано | только требования в `docs/audit/PRODUCTION_READINESS.md` |
| Регистрация | дефект | выбранная роль игнорируется (`Register.tsx:36`), `console.log` ответа API |

### Дефекты по приоритетам (исходные)

| # | Приоритет | Дефект | Первопричина | Способ устранения |
|---|---|---|---|---|
| D1 | P0 | Нет интеграции с LLM, нет хранения ключей | решение по провайдеру принято, реализация не начата | AI Gateway с адаптерами, шифрование секретов, SSRF-защита |
| D2 | P0 | AI-заказ обрабатывается в HTTP-запросе | нет фоновой очереди | очередь на тех же таблицах заказов, отдельный воркер |
| D3 | P1 | Заказ остаётся `processing` при падении, `failed` не ставится | нет обработки исключений | статусы по итогам элементов, восстановление |
| D4 | P1 | `failure_reason=str(e)` | — | очистка секретов (`app/ai/redact.py`) |
| D5 | P1 | Инверсия темы | исторический обход в `ThemeContext` | вернуть `.dark` = тёмная, миграция значения в localStorage |
| D6 | P1 | Нет readiness и request id | — | `/readyz`, X-Request-ID, раздел «Система» |
| D7 | P1 | PostgreSQL не в CI | conftest по умолчанию SQLite | сервис postgres в CI + `TEST_DATABASE_URL` |
| D8 | P1 | Нет бэкапов | бесплатная БД Render | runbook резервного копирования и восстановления |
| D9 | P1 | Нет MFA и управления сотрудниками | — | требует решения владельца (MFA); API ролей — отдельная задача |
| D10 | P2 | Гонка в квоте AI | read-modify-write | условный UPDATE (как в бюджетах шлюза) |
| D11 | P2 | `hide_parameters` не включён | — | `create_engine(..., hide_parameters=not IS_LOCAL)` |
| D12 | P2 | N+1 в каталоге репетиторов, лидерборд без кэша | — | пакетные запросы / кэш |
| D13 | P2 | Роль при регистрации игнорируется | недоделка UI | убрать выбор или реализовать |

## Журнал работ

* Окружение: venv и временный кластер PostgreSQL 17 (порт 55432, `fsync=off`)
  в scratchpad сессии; `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/<db>`.
* В `node_modules` не было нативных пакетов rollup/esbuild для linux-arm64
  (установлены под macOS). Доставлены `npm install --no-save --no-package-lock`,
  пакеты darwin-arm64 сохранены; `package.json`/lock не менялись.
  **Поправка (19.12.2026, вечер):** позже для браузерных прогонов выполнен
  `npm i --no-save puppeteer-core` без `--no-package-lock`; npm удалила несовпадающие с
  платформой пакеты: `@esbuild/darwin-arm64`, `@rollup/rollup-darwin-arm64`,
  `@tauri-apps/cli-darwin-arm64`, `fsevents` (а также часть каталогов `node_modules/@types/* 2`).
  `package.json` и `package-lock.json` не изменены. На Mac нужно выполнить
  `cd mathlingo-frontend && npm install` — иначе `vite`/`tauri` не запустятся.
* **P0 — AI Gateway (backend), 19.12.2026.** Пакет `mathlingo-backend/app/ai/`:
  `types`, `redact`, `secrets` (AES-256-GCM, `AI_SECRETS_KEYS`, AAD = uid подключения + поле,
  ротация), `netguard` (проверка всех адресов DNS, привязка к IP с SNI, без редиректов,
  allowlist'ы `AI_LOCAL_ENDPOINTS` / `AI_ALLOWED_CUSTOM_HOSTS`), `providers/` (каталог 15
  провайдеров; адаптеры openai_compat, anthropic, gemini, gigachat, mock), `budget`
  (резерв→итог условным UPDATE), `breaker`, `settings`, `prompts`, `gateway`.
  Админ-API `app/routes/admin_ai_gateway.py` (`/admin/ai/*`, только superadmin для изменений).
  Миграция `b7c1d2e3f4a5` (10 таблиц AI).
* **Чубзик 3.0 (backend):** `app/services/assistant_ai.py`; `/api/exam/tasks/{id}/hint` отдаёт
  детерминированную подсказку + `ai_status`/`ai_text`. Флаг `ai_assistant` (по умолчанию выключен),
  режимы deterministic/hybrid/ai/off, лимит AI-подсказок на задание, фильтр раскрытия ответа.
* **Флаги, обратная связь, уведомления (backend):** `app/services/feature_flags.py`,
  `app/services/notifications.py`, `app/routes/platform.py`; режим обслуживания (middleware),
  флаги registration/leaderboard/tutors проверяются сервером. Миграция `c8d3e4f5a6b7`.
* **Проверки:** pytest 713 passed на SQLite и на PostgreSQL 17 (было 604); новые тесты:
  `test_ai_core.py` (55), `test_ai_admin_api.py` (22), `test_assistant_ai.py` (16),
  `test_platform_features.py` (16). Миграции: полная цепочка с нуля на PostgreSQL до
  `c8d3e4f5a6b7`, затем downgrade до `aa15a3bb0067` и снова upgrade — успешно; расхождений
  ORM и схемы по новым таблицам нет (`alembic compare_metadata`).
* **Проверка после ревью (19.12.2026):**
  1. `requirements.txt`: закреплены `httpx==0.29.0`, `cryptography==51.0.1`, `certifi==2026.11.20`.
     Проверено: чистый venv только из `requirements.txt`, `import main` при
     `APP_ENV=production` без каких-либо AI-переменных — успешно (194 пути API).
  2. Непредусмотренные исключения адаптера превращаются в `bad_response` (fallback,
     резерв бюджета закрывается); сбой AI-части подсказки → `ai_status=unavailable`,
     детерминированная подсказка остаётся (тесты `test_unexpected_adapter_exception_is_contained`,
     `test_reservations_always_closed`, `test_ai_crash_keeps_deterministic_hint`).
  3. `tests/test_ai_network.py`: настоящий локальный HTTP- и HTTPS-сервер (свой CA,
     сертификаты из `cryptography`). Соединение по закреплённому IP с SNI проходит
     проверку сертификата для `llm.test`; без доверенного CA — отказ; сертификат на
     другое имя — `Hostname mismatch, certificate is not valid for 'llm.test'`.
  4. Уровень AI-подсказки ограничивается сервером (не выше выданного + 1).
  5. Неверные поля AI-контекста подсказки приводятся к допустимым, а не дают 422.
  6. Записи тестового адаптера (`is_test`) не входят в сводные итоги и выводятся отдельно.
  * gitleaks локально не установлен — не запускался; строки с фиктивными ключами в тестах
    помечены `gitleaks:allow`.
  * pytest: 727 passed (SQLite).
* **P1 — Playground, реестр промптов, «Система», Content Studio (19.12.2026).**
  `app/ai/math_suite.py`, `app/routes/admin_ai_playground.py`, `app/routes/admin_ai_prompts.py`,
  `app/services/observability.py`, `app/routes/system.py`, `app/worker.py`, миграция
  `d9e4f5a6b7c8` (колонки очереди: `attempts`, `locked_until`, `idempotency_key`, …).
  Фронтенд: раздел «Искусственный интеллект» (9 вкладок), «Флаги функций», «Обратная связь»,
  «Система», кнопка отзыва, колокольчик уведомлений, баннер обслуживания, Чубзик 3.0.
* **Закрытые дефекты:** D2 (воркер), D3 (`failed` для заказа), D4 (redact), D5 (тема; новый
  ключ `mathlingo.theme`), D6 (`/readyz`, X-Request-ID), D10 (атомарная квота), D11
  (`hide_parameters`). Открыты: D7, D8, D9, D12, D13.
* **Найдено и исправлено по ходу:**
  1. Учитель видел отзывы всех учеников → доступ только superadmin/content_manager.
  2. Режим Чубзика `off` не выключал подсказки → 409 `assistant_off`, интерфейс прячет кнопку.
  3. Режим `ai` выглядел как `hybrid` → текст модели основной, правила — запасной вариант.
  4. Три флага (`experimental_games`, `experimental_sections`, `adaptive_learning`) не
     проверялись кодом → признак `wired=False` и пометка в админке; тест-страховка.
  5. Колокольчик в шапке ломал раскладку на 375/768 px (i18n-matrix) → отступы ссылок,
     бейдж внутри кнопки.
  6. Нет кнопки ротации ключа в интерфейсе → «Перешифровать секреты».
  7. Не было тестов: ротация через API, отказ проверки математики в Content Studio.
* **Тесты e2e подправлены (не ослаблены):** `lib.cjs` пишет тему в новый ключ;
  `learning-flow.cjs` ищет кнопки игры вне `<nav>` (бейдж «1» совпадал с вариантом ответа «1»);
  `auth-regression.cjs` проверяет сохранение `mathlingo.theme`.
* **Не сделано (P2):** адаптивные рекомендации, аналитика по этапу 14, импорт/экспорт
  с dry-run, оптимизация (D12), i18n старых панелей (включая `AiQueuePanel`), чтение
  флагов фронтендом.
* **Влияние на Android (общий фронтенд, `src-tauri/` и `src/platform/` не менялись):**
  шапка (колокольчик, баннер), тема (`ThemeContext`, `public/theme-init.js`, новый ключ),
  тренажёр экзамена (кнопка отзыва, Чубзик). Тост `AndroidPlatformBridge` (`src/platform/`,
  не менялся) написан как `bg-gray-900 dark:bg-slate-100`: при прежней инверсии в светлой
  теме он был светлым на светлом фоне, теперь — тёмный на светлой теме и светлый на тёмной
  (обычная схема snackbar). На устройстве не проверялось.
