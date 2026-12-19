# AI Content Studio

Админка → «Искусственный интеллект» → «Генерация контента» (прежний адрес
`/admin/ai-queue` перенаправляет сюда). Это расширение существующей очереди
`ai_generation_orders` / `ai_generation_items`, а не вторая очередь.

## Провайдеры заказа

| `provider` | Где выполняется | Когда использовать |
|---|---|---|
| `mock` (по умолчанию, как раньше) | синхронно в HTTP-запросе, `MockAIProvider` | демонстрация конвейера, тесты |
| `gateway` | фоновый воркер, AI Gateway (назначение `exercise_generation`) | реальная генерация; нужны флаг `ai_content` и включённый маршрут |

## Конвейер элемента

```mermaid
stateDiagram-v2
    [*] --> pending: заказ gateway
    pending --> processing: воркер захватил (условный UPDATE, аренда 180 с)
    processing --> pending: сбой воркера / истекла аренда (attempts < 3)
    processing --> failed_generation: ошибка модели или attempts > 3
    processing --> failed_validation: не прошла структура (поля, типы, варианты)
    processing --> failed_answer_check: check_expression ≠ correct_answer
    processing --> failed_duplicate: совпадает с заданием того же навыка
    processing --> ready: создан черновик Task(status=draft, source=ai)
    failed_generation --> pending: «Повторить» (1 единица квоты)
    failed_validation --> pending: «Повторить»
    failed_answer_check --> pending: «Повторить»
    failed_duplicate --> pending: «Повторить»
    ready --> [*]
```

Дальше черновик идёт обычным путём модерации заданий:
`draft → in_review → approved → published` (`app/routes/admin_tasks.py`).
**Автопубликации нет**: воркер не создаёт ничего, кроме черновика. Публикация
возможна только из `approved` ролями `superadmin`/`content_manager`, поэтому
повторная публикация уже опубликованного задания отклоняется.

## Шаги проверки (`app/services/ai_pipeline.py`)

1. **Генерация** — `GatewayAIProvider`: системный промпт из реестра (`content.exercise`)
   + неизменяемые guardrails, ответ в JSON по схеме, лишние поля отбрасываются.
   В `generation_meta` сохраняются провайдер, модель, токены, стоимость, `is_test`,
   `fallback_used` — без текста промпта.
2. **Структура** — обязательные поля, типы ответа, варианты для выбора.
3. **Математика** — если модель вернула `check_expression`, оно вычисляется
   безопасным интерпретатором и должно совпасть с `correct_answer`.
4. **Дубликаты** (только `gateway`) — нормализованный текст против заданий того же навыка.
5. **Черновик** — `Task(draft)`; защита от второго черновика при повторе (`task_id` уже есть).
6. **Предпросмотр и модерация** — в интерфейсе очереди и в разделе заданий.

## Идемпотентность и восстановление

* `idempotency_key` (8–64 символа) уникален: повтор того же запроса тем же сотрудником
  возвращает существующий заказ без списания квоты; чужой ключ → 409; гонка двух
  одновременных запросов разрешается уникальным индексом.
* Квота списывается атомарно (`UPDATE … WHERE used + n <= monthly_limit`).
* Воркер: аренда `locked_until`; упавший воркер не блокирует задание навсегда;
  `attempts` ограничен (3); неожиданное исключение → откат и `pending`/`failed_generation`.
* Синхронный заказ (`mock`) при неожиданной ошибке помечается `failed`, его элементы —
  `failed_generation` (раньше заказ навсегда оставался `processing`).

## Запуск воркера

```bash
cd mathlingo-backend
python -m app.worker            # цикл, SIGTERM — мягкая остановка
python -m app.worker --once     # одно задание (cron / отладка)
```

Нужны те же `DATABASE_URL`, `REDIS_URL`, `AI_SECRETS_KEYS`, что у API. Воркер пишет
heartbeat в Redis (`worker:content:heartbeat`); раздел «Система» показывает
«воркер не запущен», если heartbeat старше 120 с. **Воркер не добавлен в `render.yaml`
/ docker-compose** — это шаг развёртывания (см. PRODUCTION_READINESS.md).

## Проверено

* `tests/test_content_studio.py` (11): захват одного задания двумя воркерами,
  восстановление после истёкшей аренды, лимит попыток, дубликаты, проверка математики,
  идемпотентность, повтор, отказ без флага, атомарность квоты (на PostgreSQL — параллельно),
  перевод синхронного заказа в `failed`.
* e2e: вкладка открывается без ошибок (`ai-platform.cjs` A6). Генерация реальной моделью
  не выполнялась.
