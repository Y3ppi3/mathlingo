# Маршрутизация AI, повторы и fallback

## Реестр моделей

Модель (`ai_models`) — запись администратора: подключение, `model_id` провайдера,
статус (`active`, `disabled`, `deprecated`), возможности (`json`, `vision`, …),
окно контекста, предел вывода, цены за 1M токенов и валюта. Всё, что не заполнено,
остаётся неизвестным (`null`): платформа не подставляет характеристики и цены
«по памяти». Список моделей провайдера можно запросить кнопкой
(`GET /admin/ai/connections/{id}/remote-models`) — это сетевой запрос, при открытии
страницы он не выполняется.

## Назначения

| Ключ | Назначение | Чей запрос |
|---|---|---|
| `hint` | Подсказки Чубзика | ученик |
| `explanation` | Объяснение решения | ученик |
| `error_analysis` | Разбор ошибки | ученик |
| `exercise_generation` | Генерация упражнений (Content Studio) | сотрудник |
| `game_scenario` | Сценарии игр | сотрудник |
| `learning_map` | Учебные карты | сотрудник |
| `content_review` | Проверка контента | сотрудник |
| `translation` | Перевод | сотрудник |
| `admin_tools` | Инструменты администратора | сотрудник |

Подключены к коду сейчас: `hint` (Чубзик) и `exercise_generation` (Content Studio);
остальные маршруты можно настроить заранее, вызывающего кода у них пока нет.

Маршрут (`ai_routes`): `enabled`, цепочка до 6 шагов (`max_chain` по умолчанию 4),
`allow_fallback`, `allow_external` (false — только локальные провайдеры),
`max_cost_per_request`. Новый маршрут выключен.

## Алгоритм

```mermaid
flowchart TD
    S["запрос"] --> R{"маршрут включён и цепочка не пуста?"}
    R -->|"нет"| U["AIUnavailable: disabled / no_route"]
    R -->|"да"| H["следующий шаг цепочки"]
    H --> C{"модель активна, провайдер доступен,<br/>allow_external, breaker закрыт,<br/>цена известна при денежных лимитах?"}
    C -->|"нет"| SK["skipped — в журнал"] --> N
    C -->|"да"| B{"резерв бюджета"}
    B -->|"исчерпан"| D["denied → AIUnavailable: budget, без fallback"]
    B -->|"ок"| A["попытка"]
    A -->|"ok"| OK["ответ + итог бюджета"]
    A -->|"retryable: rate_limit, server, timeout, unavailable"| W{"попыток < 1+max_retries<br/>и до дедлайна?"}
    W -->|"да"| J["пауза: min(max, base·2^n) × jitter 0.5–1, учитывает Retry-After"] --> A
    W -->|"нет"| N
    A -->|"auth, bad_request, config, blocked, quota, bad_response"| N
    N{"allow_fallback и шаги остались,<br/>общий срок не истёк?"} -->|"да"| H
    N -->|"нет"| U2["AIUnavailable: all_failed"]
```

## Значения по умолчанию (`ai_settings.resilience`)

| Параметр | По умолчанию |
|---|---|
| `max_retries` (повторов на шаг) | 1 |
| `backoff_base_s` / `backoff_max_s` | 0,5 / 4 |
| `breaker_failures` (ошибок подряд) | 3 |
| `breaker_cooldown_s` | 60 |
| `max_chain` | 4 |
| `total_deadline_s` | 45 |

Circuit breaker хранит состояние в Redis (`ai:breaker:*`), при недоступности Redis —
в памяти процесса. Считаются только сбои провайдера (5xx, таймаут, 429, недоступность).
Сброс вручную: `POST /admin/ai/models/{id}/reset-breaker`.

## Лимиты (`ai_settings.limits`)

Глобальные суточные и месячные лимиты запросов и (если задано) денег, лимиты на
ученика и сотрудника в сутки, по назначению, `max_input_chars`, `max_output_tokens`,
`max_concurrency` (одновременных запросов на процесс). Резерв выполняется условным
`UPDATE … WHERE used + reserved + n <= limit` — параллельные запросы не превышают
лимит (тест `test_budget_reserve_is_atomic_under_concurrency` на PostgreSQL идёт
в 20 потоков). Неуспешный, но отправленный запрос списывается по оценке.

## Отмена

Ученик может нажать «Не ждать»: фронтенд прерывает HTTP-запрос (AbortController),
детерминированная подсказка уже показана. Playground отменяет запуск так же, но только
на стороне браузера: сервер доводит уже начатый прогон до конца (не больше 60 ячеек и
общего дедлайна) и сохраняет его в истории. Серверной отмены по разрыву соединения нет —
это ограничение. Причины `AIUnavailable`: `disabled`, `no_route`, `budget`, `busy`
(превышен `max_concurrency`), `too_large`, `all_failed`, `cancelled`.
