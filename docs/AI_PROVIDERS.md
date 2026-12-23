# Поддерживаемые LLM-провайдеры

Факты о протоколах сверены с официальной документацией **19.12.2026** (ссылки ниже).
Реальные запросы с ключами не выполнялись: все автоматические тесты идут через
тестовый транспорт (`httpx.MockTransport`) и тестовый адаптер `mock`. **Работа с
настоящими провайдерами в этой среде не проверялась.**

«НЕ ПОДТВЕРЖДЕНО» — прочитанная официальная страница этого не сообщает; код в
таких местах не полагается на догадку (возможность выключена или берётся из ответа).

## Адаптеры

| Адаптер | Провайдеры | Почему отдельный |
|---|---|---|
| `openai_compat` | OpenAI, DeepSeek, xAI, Mistral, Qwen (DashScope compatible-mode), OpenRouter, YandexGPT (совместимый режим), Ollama, LM Studio, vLLM, «свой OpenAI-совместимый» | один протокол `POST {base}/chat/completions`, SSE до `data: [DONE]`, `usage.prompt_tokens/completion_tokens`; различия (имя лимита вывода, режим JSON, схема авторизации, доп. заголовки) — параметры каталога |
| `anthropic` | Anthropic | Messages API: `x-api-key`, `anthropic-version`, другие блоки ответа и события потока |
| `gemini` | Google Gemini | совместимый с OpenAI режим Google помечает как бету, usage в нём не описан; нативный `generateContent` даёт `usageMetadata` |
| `gigachat` | GigaChat | OAuth-обмен ключа авторизации на токен (30 мин), `RqUID`, `scope`, CA Минцифры; JSON Schema в другой форме |
| `mock` | тестовый адаптер | детерминированные ответы без сети; помечается как «тестовый» везде, включается только в local/тестах или явным `AI_ALLOW_MOCK_PROVIDER=true` |

## Каталог

| Провайдер | Адрес API (зашит в коде) | Авторизация | Лимит вывода | JSON | Список моделей | Источник |
|---|---|---|---|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `Authorization: Bearer` | `max_completion_tokens` | `json_object`, `json_schema` | `GET /models` | developers.openai.com/api/reference/resources/chat |
| Anthropic | `https://api.anthropic.com/v1` | `x-api-key`, `anthropic-version: 2026-10-21` | `max_tokens` | `output_config.format` (`json_schema`) | `GET /models` | справочник Claude API (навык claude-api), platform.claude.com |
| DeepSeek | `https://api.deepseek.com` | `Bearer` | `max_tokens` | только `json_object`, слово «JSON» обязано быть в промпте | `GET /models` | api-docs.deepseek.com |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `x-goog-api-key` (ключ не в URL) | `generationConfig.maxOutputTokens` | `responseMimeType` + `responseJsonSchema` | `GET /models` — форма ответа НЕ ПОДТВЕРЖДЕНА | aistudio.google.com/api-reference/generate-content |
| xAI | `https://api.grok.com/v1` (по умолчанию) или `https://api.x.ai/v1` (прежний) | `Bearer` | `max_completion_tokens` | имена типов `response_format` НЕ ПОДТВЕРЖДЕНЫ — JSON-режим выключен | НЕ ПОДТВЕРЖДЕНО | docs.grok.com/developers/rest-api-reference/inference/chat-completions |
| Mistral AI | `https://api.mistral.ai/v1` | `Bearer` | `max_tokens` | `json_object`, `json_schema` | `GET /models` (объект или массив) | docs.mistral.ai/api/endpoint/chat |
| Qwen / DashScope | регион из списка: `dashscope-intl.aliyuncs.com/compatible-mode/v1` (Сингапур), `dashscope.aliyuncs.com/compatible-mode/v1` (Пекин) или хост рабочего пространства `{workspace}.{регион}.maas.aliyuncs.com/compatible-mode/v1` | `Bearer` (ключ привязан к региону) | `max_tokens` | `response_format` НЕ ПОДТВЕРЖДЁН — выключен | НЕ ПОДТВЕРЖДЕНО | alibabacloud.com/help/en/model-studio/regions |
| YandexGPT | `https://ai.api.cloud.yandex.net/v1` | `Authorization: Api-Key` + `OpenAI-Project: <folder_id>`; модель `gpt://<folder_id>/<model>` | НЕ ПОДТВЕРЖДЕНО для совместимого режима — передаётся `max_tokens` | `json_schema` | НЕ ПОДТВЕРЖДЕНО | aistudio.yandex.ru/docs/en/ai-studio/operations/generation/completions-structured |
| GigaChat | токен: `https://ngw.devices.sberbank.ru:9443/api/v2/oauth`; API: `https://api.giga.chat/v1` | Basic (ключ авторизации) → `Bearer` токен; `RqUID`; `scope` = `GIGACHAT_API_PERS` / `_B2B` / `_CORP` | `max_tokens` | `{"type":"json_schema","schema":…}` (без обёртки), `json_object` нет | `GET /models` | developers.sber.ru/docs/files/openapi/gigachat/api.yml |
| OpenRouter | `https://openrouter.ai/api/v1` | `Bearer`; необязательно `HTTP-Referer`, `X-OpenRouter-Title` | `max_tokens` | `response_format` | `GET /models` | openrouter.ai/docs/api/reference/overview |
| Ollama | только из `AI_LOCAL_ENDPOINTS`, путь `/v1` (по умолчанию `http://localhost:11434/v1`) | ключ не нужен | `max_tokens` | `response_format` | `GET /v1/models` | docs.ollama.com/api/openai-compatibility |
| LM Studio | только из `AI_LOCAL_ENDPOINTS` (по умолчанию `http://localhost:1234/v1`) | по умолчанию без ключа; если включена авторизация — `Bearer` | `max_tokens` | НЕ ПОДТВЕРЖДЕНО — выключен | `GET /v1/models` | lmstudio.ai/docs/developer/openai-compat |
| vLLM | только из `AI_LOCAL_ENDPOINTS` (пример `http://localhost:8000/v1`) | `--api-key` (необязательно) | `max_tokens` | `json_object`, `json_schema` | `GET /v1/models` | docs.vllm.ai/…/openai_compatible_server |
| Свой OpenAI-совместимый | только хост из `AI_ALLOWED_CUSTOM_HOSTS`, только https | `Bearer` (необязательно) | `max_tokens` | выключен (неизвестен) | `GET /models` | — |

### Особенности, которые учтены

* **Рассуждения (проверено 23.12.2026).** DeepSeek и `qwen3.8-flash`, `qwen3.7-plus`
  по умолчанию «размышляют». Для подсказок шлюз это выключает
  (`ChatRequest.thinking=False`): DeepSeek — `"thinking": {"type": "disabled"}`,
  Qwen — `"enable_thinking": false`. Источники:
  api-docs.deepseek.com/guides/thinking_mode,
  alibabacloud.com/help/en/model-studio/deep-thinking. Для GigaChat и Cloud.ru такого
  переключателя в прочитанной документации нет.
* **GigaChat: доступ (проверено 23.12.2026).** Для юридических лиц прямой API Сбера
  закрыт для новых клиентов с 01.11.2026, а оплата по мере использования действовала
  до 30.11.2026; Сбер направляет на cloud.ru
  (developers.sber.ru/docs/ru/gigachat/tariffs/legal-tariffs). Физлицам новые пакеты
  не продаются (…/individual-tariffs); выдаётся ли ещё бесплатный объём новым
  пользователям, документация не говорит. Cloud.ru Foundation Models совместим с
  OpenAI: `https://foundation-models.api.cloud.ru/v1`, модели вида
  `GigaChat/GigaChat-3-Pro` (cloud.ru/docs/foundation-models/ug/topics/quickstart).
* **GigaChat: проверка (23.12.2026).** С ключом физлица `GET /models` вернул
  `GigaChat-2`, `GigaChat-2-Pro`, `GigaChat-2-Max`, `GigaChat-3-Lightning`,
  `GigaChat-3-Pro`, `GigaChat-3-Ultra` и модели эмбеддингов; чат работает. Физлицам
  доступен один поток (developers.sber.ru/docs/ru/gigachat/limitations).
* **GigaChat и TLS.** Сертификаты `api.giga.chat` и `ngw.devices.sberbank.ru` подписаны
  корневым сертификатом НУЦ Минцифры, которого нет в системных хранилищах. Проверку
  TLS код не отключает никогда; путь к PEM-файлу задаётся переменной
  `AI_GIGACHAT_CA_BUNDLE` (сертификат публикуется на gosuslugi.ru/crt). Без неё
  проверка подключения честно вернёт ошибку TLS.
* **Токен GigaChat** живёт 30 минут, `expires_at` — в миллисекундах; кэшируется в
  памяти процесса до истечения (с запасом 60 с) и запрашивается заново при 401.
* **OpenRouter** присылает строки-комментарии `: OPENROUTER PROCESSING` и ошибку
  посреди потока при HTTP 200 — парсер потока это учитывает.
* **DeepSeek** может вернуть пустой ответ в JSON-режиме — шлюз проверяет результат
  как недоверенные данные и считает пустой/невалидный JSON ошибкой `bad_response`.
* **Usage.** Если провайдер не прислал число токенов, в журнал пишется `NULL`, а не
  оценка; стоимость такого запроса помечается «неизвестна».
* **xAI** публикует Chat Completions как «legacy» (новые функции — в Responses API).
* **DashScope** называет старые домены устаревающими (без новых функций с 30.09.2026).

## Что не проверено

* Ни один провайдер не вызывался с настоящим ключом — нет ключей и разрешения на
  платные запросы. Корректность адаптеров подтверждена тестами против записанных
  по документации форматов ответов.
* Коды ошибок Gemini, Mistral, Yandex, DashScope, xAI (кроме 400) в документации не
  найдены; шлюз классифицирует их по HTTP-статусу общим правилом.

## Что проверено и что владелец проверяет вручную

Платные запросы и реальные ключи в этой работе не использовались. Все адаптеры проверены
только на поддельных ответах (`httpx.MockTransport`), повторяющих форматы из официальной
документации. «Вручную» — действие владельца с собственным официальным ключом:
«Проверить подключение» (бесплатный список моделей, где он есть), один короткий запрос
в «Тестировании», одна намеренная ошибка (например, отозванный ключ).

| Провайдер | Проверка подключения | Список моделей | Ответ | Поток | Форматы ошибок | Токены в ответе |
|---|---|---|---|---|---|---|
| OpenAI | мок · вручную | мок · вручную | мок · вручную | мок · вручную | мок (`insufficient_quota`, 401/403/404/429) · вручную | мок · вручную |
| Anthropic | мок · вручную | мок · вручную | мок · вручную | мок (события `error`) · вручную | мок (типы из документации) · вручную | мок · вручную |
| DeepSeek | мок · вручную | мок · вручную | мок · вручную | мок · вручную | мок (402) · вручную | мок · вручную |
| Gemini | мок · вручную | мок · вручную | мок · вручную | мок · вручную | мок («API key not valid»); квоту от лимита частоты не отличить | мок · вручную |
| xAI, Qwen, YandexGPT | мок · вручную | нет (не поддерживается адаптером) | мок · вручную | мок · вручную | по статусу · вручную | мок · вручную (Yandex присылает строки) |
| Mistral, OpenRouter | мок · вручную | мок · вручную | мок · вручную | мок · вручную | по статусу; OpenRouter — 402 и ошибка в потоке · вручную | мок · вручную |
| GigaChat | мок (OAuth) · вручную | мок · вручную | мок · вручную | мок · вручную | по статусу · вручную | мок · вручную |
| Ollama, LM Studio, vLLM, OpenAI-совместимый | мок · вручную на своём сервере | мок · вручную | мок · вручную | мок · вручную | по статусу | часто не сообщают — показывается «нет данных», а не 0 |

Классы ошибок и правила повторов — `AI_GATEWAY.md`, «Классификация ошибок».
