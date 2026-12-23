# AI Gateway

Единая точка вызова языковых моделей: `mathlingo-backend/app/ai/gateway.py`.
Ни один модуль платформы не обращается к провайдерам напрямую. Обучение работает
и без AI: каждый вызывающий код имеет детерминированный запасной путь.

См. также: [AI_PROVIDERS.md](AI_PROVIDERS.md) (провайдеры и источники),
[AI_ROUTING.md](AI_ROUTING.md) (маршруты, повторы, fallback),
[AI_SECURITY.md](AI_SECURITY.md) (секреты, SSRF, prompt injection).

## Состав

| Модуль | Назначение |
|---|---|
| `app/ai/types.py` | `ChatRequest`, `ChatResponse`, `ProviderError(kind)`, `AIUnavailable` |
| `app/ai/providers/` | каталог: 14 провайдеров + тестовый адаптер; адаптеры `openai_compat`, `anthropic`, `gemini`, `gigachat`, `mock` |
| `app/ai/netguard.py` | разрешённые адреса, DNS-проверка, закрепление IP с SNI, без редиректов |
| `app/ai/secrets.py` | AES-256-GCM, кольцо ключей `AI_SECRETS_KEYS`, ротация |
| `app/ai/redact.py` | очистка текстов ошибок и логов от ключей и токенов |
| `app/ai/settings.py` | лимиты, режим Чубзика, устойчивость (значения по умолчанию + границы) |
| `app/ai/budget.py` | резерв и итог бюджета атомарным условным UPDATE |
| `app/ai/breaker.py` | circuit breaker на модель (Redis) |
| `app/ai/prompts.py` | реестр системных промптов: версии, guardrails, подстановка |
| `app/ai/math_suite.py` | детерминированный математический набор для Playground |
| `app/ai/gateway.py` | `Gateway.chat(...)` — маршрут, цепочка, журнал |

Таблицы (миграция `b7c1d2e3f4a5`): `ai_connections`, `ai_models`, `ai_routes`,
`ai_settings`, `ai_request_logs`, `ai_usage_counters`, `ai_prompt_versions`,
`ai_playground_scenarios`, `ai_playground_runs` и др.

## Поток запроса

```mermaid
sequenceDiagram
    participant C as Вызывающий код (подсказка, Content Studio, Playground)
    participant G as Gateway.chat
    participant B as budget / breaker
    participant N as netguard
    participant P as Провайдер
    participant L as ai_request_logs
    C->>G: purpose, ChatRequest, actor
    G->>G: маршрут включён? размер запроса ≤ max_input_chars
    loop шаги цепочки (≤ max_chain)
        G->>B: breaker разомкнут? цена известна при денежных лимитах?
        G->>B: reserve (условный UPDATE)
        alt лимит исчерпан
            B-->>G: BudgetExceeded → отказ без fallback
        end
        G->>N: адрес из каталога / allowlist, DNS → IP, TLS с SNI
        N->>P: запрос (повторы ≤ max_retries, backoff + jitter)
        P-->>G: ответ или ProviderError(kind)
        G->>B: settle (фактические токены и цена), состояние breaker
        G->>L: метаданные (без текста промпта и ответа)
    end
    G-->>C: GatewayResult или AIUnavailable
    Note over C: AIUnavailable → детерминированный путь
```

## Классификация ошибок

Класс (`ProviderError.kind`) решает, повторять ли запрос, считать ли сбой для circuit
breaker и что показать в «Проверить подключение» (подпись — `KIND_LABELS` в
`app/ai/types.py`; в сообщении сначала идёт код класса, затем подпись и очищенный текст).

| Класс | Когда | Повтор | Breaker | Следующая модель цепочки |
|---|---|---|---|---|
| `auth` | 401; 400 с «API key not valid» (Gemini) | нет | нет | да |
| `permission` | 403 (Anthropic `permission_error`, Gemini `PERMISSION_DENIED`) | нет | нет | да |
| `model_unavailable` | 404; 400 с `model_not_found` / «does not exist» | нет | нет | да |
| `quota` | 402; 429 с `insufficient_quota` (OpenAI) или `enforced_spend_limit_reached` (Anthropic); 400 «credit balance is too low» (Anthropic) | нет | нет | да |
| `rate_limit` | прочие 429 (учитывается `retry-after`) | да | да | да |
| `server` | 5xx, включая 529 | да | да | да |
| `timeout` | 408, 504, таймаут клиента | да | да | да |
| `unavailable` | сеть: DNS, соединение, обрыв | да | да | да |
| `tls` | ошибка сертификата или рукопожатия (проверка TLS **не** отключается) | нет | нет | да |
| `config`, `blocked`, `bad_request`, `bad_response` | настройка, запрет адреса, отказ в запросе, кривой ответ | нет | нет | да |

Ошибки посреди потока Anthropic (HTTP уже 200) сопоставляются по `error.type` из
официальной документации (`STREAM_ERROR_KINDS` в `providers/anthropic.py`).
Маркеры в теле взяты только из официальной документации: OpenAI Error codes,
Anthropic API errors (platform.claude.com/docs/en/api/errors), DeepSeek Error Codes,
Gemini troubleshooting. Неизвестное тело классифицируется по статусу.

**Ограничение:** Gemini возвращает `429 RESOURCE_EXHAUSTED` и при лимите частоты, и при
исчерпании квоты — различить по ответу нельзя, такой ответ считается `rate_limit`.
Остальные провайдеры (YandexGPT, GigaChat, Mistral и т. д.) классифицируются по статусу.
С реальными ключами классификация **не проверялась** (платные запросы запрещены) —
проверено на ответах, повторяющих примеры из документации
(`tests/test_ai_core.py::test_error_taxonomy_from_official_bodies` и соседние).

## Что пишется в журнал

`ai_request_logs` хранит только метаданные: назначение, провайдер, модель, статус
(`ok`, `error`, `denied`, `skipped`), тип ошибки, задержку, токены, стоимость
(`reported` от провайдера или `estimated` по ценам из реестра), признак `is_test`,
номер шага цепочки, `request_id`. Текст промпта и ответа не хранится. Ученик и
сотрудник записываются HMAC-псевдонимом, а не идентификатором.

## Тестовый адаптер (mock)

Доступен только при `APP_ENV=local` или `AI_ALLOW_MOCK_PROVIDER=true`.
Ответы помечены «[тест]», в журнале и Playground — `is_test=true` и метка
«тестовый адаптер»; в сводные расходы не входят. Результаты mock не являются
измерениями качества моделей.

## Переменные окружения

| Переменная | Назначение |
|---|---|
| `AI_SECRETS_KEYS` | `v2:<base64 32 байта>,v1:<…>` — ключи шифрования секретов (не JWT secret) |
| `AI_SECRETS_ACTIVE_KEY` | версия ключа для новых записей (по умолчанию первая в списке) |
| `AI_LOCAL_ENDPOINTS` | `host:port` локальных серверов (Ollama, LM Studio, vLLM), разрешённых в production |
| `AI_ALLOWED_CUSTOM_HOSTS` | `host[:port]` для «OpenAI-совместимого» подключения (только https) |
| `AI_ALLOW_MOCK_PROVIDER` | `true` — тестовый адаптер вне local (стенды, e2e) |
| `AI_GIGACHAT_CA_BUNDLE` | путь к сертификату Минцифры для GigaChat (TLS-проверка не отключается) |
| `AI_<PROVIDER>_<FIELD>` | секрет из окружения, если в БД его нет (например `AI_OPENAI_API_KEY`) |

## Чего шлюз не делает

* не выполняет запросы при открытии страниц админки — только по кнопке;
* не повторяет запрос бесконечно и не строит цепочку длиннее `max_chain`;
* не отключает проверку TLS и не следует редиректам;
* не исполняет ответ модели (HTML, код, ссылки) — это недоверенные данные.
