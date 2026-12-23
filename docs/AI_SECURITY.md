# Безопасность AI

## Секреты провайдеров

| Требование | Как выполнено | Проверка |
|---|---|---|
| Не хранить в открытом виде в PostgreSQL | AES-256-GCM (`cryptography`), AAD = uid подключения + имя поля; в БД `v1:<nonce+ciphertext>` | `test_ai_core.py::test_secret_roundtrip_and_aad_binding`, `test_ai_admin_api.py::test_secret_never_returned_and_encrypted_at_rest` |
| Ключ шифрования отдельно от БД, не JWT secret | `AI_SECRETS_KEYS` в окружении; `SECRET_KEY` не используется | `test_ai_core.py::test_secret_refuses_without_key` |
| Без ключа шифрования — не сохранять | `SecretsUnavailable` → 409, подключение без секрета не создаётся | `test_ai_admin_api.py::test_secret_refused_without_encryption_key` |
| Не возвращать через GET | API отдаёт `{has_secret, hint:"…abcd", key_version}` | e2e `ai-platform` A3, `test_ai_admin_api.py` |
| Не в localStorage/sessionStorage, не в бандле | поле `type=password`, состояние формы очищается; ключи в бандл не попадают | e2e A3 (проверка хранилищ) |
| Не в логах и ошибках | `redact.py` (шаблоны `sk-…`, `Bearer`, `api_key=` + зарегистрированные значения); `failure_reason` очищается; JSON-логи проходят через redact; `hide_parameters` у SQLAlchemy вне local | `test_ai_core.py::test_redact_patterns`, `test_error_classification_without_secret_leak` |
| Только уполномоченные роли, CSRF | изменение — `superadmin` (`CAN_MANAGE_AI`); стандартный CSRF админки | `test_ai_admin_api.py::test_rbac_only_superadmin_manages_ai` (403 для content_manager/teacher) |
| Ротация | `POST /admin/ai/secrets/rotate` перешифровывает активным ключом | `test_ai_core.py::test_secret_rotation`, `test_ai_admin_api.py::test_rotate_secrets_reencrypts_with_new_active_key` |
| Не в Git и отчётах | в тестах только фиктивные значения с пометкой `gitleaks:allow` | gitleaks локально **не запускался** (не установлен) |

## SSRF

```mermaid
flowchart TD
    A["URL из подключения"] --> B{"провайдер облачный?"}
    B -->|"да"| C["фиксированный base URL из каталога; поле URL не принимается"]
    B -->|"нет"| D{"локальный провайдер?"}
    D -->|"да"| E{"host:port в AI_LOCAL_ENDPOINTS или APP_ENV=local?"}
    D -->|"OpenAI-совместимый"| F{"https и host в AI_ALLOWED_CUSTOM_HOSTS?"}
    E -->|"нет"| X["отказ"]
    F -->|"нет"| X
    E -->|"да"| G["DNS: все адреса"]
    F -->|"да"| G
    C --> G
    G --> H{"приватные / link-local / metadata 169.254.169.254 / loopback<br/>допустимы только для разрешённых локальных"}
    H -->|"нарушение"| X
    H -->|"ок"| I["соединение с закреплённым IP, SNI = имя хоста, проверка сертификата, без редиректов"]
```

Закрепление IP исключает DNS rebinding между проверкой и соединением.
Проверено на настоящем локальном TLS-сервере (`tests/test_ai_network.py`):
верный сертификат проходит, чужое имя — `Hostname mismatch`, недоверенный CA — отказ.

## Prompt injection и недоверенный вывод

* Системные правила (`GUARDRAILS` в `app/ai/prompts.py`) не редактируются из админки и
  всегда добавляются сервером перед редактируемым промптом.
* Данные ученика (ответ, условие) передаются как данные в отдельном блоке, с ограничением длины.
* Ответ модели для Чубзика: обрезка до 600 символов, удаление тегов и управляющих символов,
  проверка на раскрытие правильного ответа (`leaks_answer`) → `ai_status=filtered`.
* Фронтенд выводит ответ только текстовым узлом (без `dangerouslySetInnerHTML`).
* Content Studio: ответ — JSON по схеме; лишние поля отбрасываются; задание проходит
  валидацию, проверку математики и модерацию человеком; автопубликации нет.

## Персональные данные

В запрос к модели не передаются имя, email, id ученика. Подсказка получает только
условие, уровень, число попыток, последний неверный ответ (≤ 200 символов) и язык.
AI-подсказки доступны только к заданиям тренажёра (`ExamTask`); в диагностике и замерах
подсказок нет. Явной проверки контекста нет — см. LEARNING_ASSISTANT.md.

## Остаточные риски

* Модель может выдать неверное объяснение — поэтому AI-текст помечен и стоит после
  детерминированной подсказки; режим по умолчанию `deterministic`, флаг `ai_assistant` выключен.
* Политики хранения данных у провайдеров разные — решение о передаче данных за рубеж
  (152-ФЗ) за владельцем (`allow_external=false` в маршруте оставляет только локальные модели).
* gitleaks и сторонний пентест не выполнялись.
