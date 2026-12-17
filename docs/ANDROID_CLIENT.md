# Android-клиент MathLingo (фаза 1)

Устанавливаемое Android-приложение на том же React-фронтенде, что и веб.
Оболочка — **Tauri 2**: собранный фронтенд лежит внутри APK и отдаётся
локально, бэкенд — существующий FastAPI по HTTPS. Отдельного UI на
Kotlin/Flutter/React Native нет.

> Статус: собирается отладочный APK (arm64-v8a + x86_64). **На эмуляторе и
> устройстве приложение ещё не запускалось** — в среде разработки нет KVM
> и USB. Проверено: сборка, манифест, права, сессия в модели origin'ов
> приложения в настольном Chromium (см. «Проверка»). Первый запуск на
> телефоне — по разделу «Установка на телефон».

## Архитектура

```
┌──────────── APK (space.mathlingo.app) ─────────────┐
│ MainActivity (Kotlin): отступы под системные      │
│   панели/вырез/клавиатуру, сброс кук на диск       │
│ Rust (src-tauri): Tauri 2, плагин opener,          │
│   запрет навигации на чужие страницы               │
│ WebView (Android System WebView)                   │
│   https://app.mathlingo.space  ← ассеты из APK     │
│   общий React-фронтенд + src/platform/android      │
└──────────────────────────┬─────────────────────────┘
                           │ HTTPS, кука token (HttpOnly, Secure, SameSite=Strict)
                           ▼
                 https://mathlingo.space  (FastAPI, тот же бэкенд, что у веба)
```

* **Общее с вебом — всё**: компоненты, упражнения и игры, API-клиент,
  аутентификация, локализация, темы, Чубзик, прогресс, настройки аккаунта.
* **Платформенный слой** — `mathlingo-frontend/src/platform/`:
  * `index.ts` — `IS_ANDROID_APP`, константа сборки (`VITE_PLATFORM=android`
    в `.env.android`). В веб-сборке она `false`, и нативный код вместе с
    `@tauri-apps/*` вырезается: веб-бандл не меняет поведения (проверено
    сравнением сборок — тот же набор чанков, без кода Tauri; основной чанк
    +0,21 кБ gzip за счёт строк перевода);
  * `android/AndroidPlatformBridge.tsx` — кнопка «Назад», внешние ссылки,
    состояние сети, возврат из фона;
  * `android/backNavigation.ts` — логика кнопки «Назад» (юнит-тесты).
* **Android-специфика** — только в `mathlingo-frontend/src-tauri/`.

### Почему Tauri и почему `app.mathlingo.space`

Сессия веба — HttpOnly-кука `token` с `SameSite=Strict` (прод) и CSRF-токен
в памяти. Обычный Tauri на Android отдаёт фронтенд с
`http(s)://tauri.localhost` — это **другой сайт**, чем API: кука
`SameSite=Strict/Lax` на `fetch` к API не уходит, а System WebView по
умолчанию ещё и отклоняет сторонние куки. Ослаблять куку до
`SameSite=None` или переходить на токены в хранилище приложения не пришлось.

Tauri 2.13 умеет отдавать приложение с собственного https-хоста
(`app.androidTauriProtocolHostname`). Хост `app.mathlingo.space` — тот же
сайт (`mathlingo.space`), что и API, поэтому:

* кука `token` отправляется и принимается как первая сторона, без изменений
  на бэкенде;
* CSRF-модель прежняя: токен из `X-CSRF-Token` ответа `GET /api/me`
  (заголовок уже в `expose_headers`) — в памяти, не в хранилище;
* бэкенду нужен только origin приложения в списке CORS/проверки Origin:
  переменная `CORS_ORIGINS=https://app.mathlingo.space` (добавлена в
  `docker-compose.prod.yml` и `render.yaml`; **код бэкенда не менялся**).
  Переменная — список через запятую: если на сервере (панель Render,
  `.env` прода) она уже задана, `https://app.mathlingo.space` нужно
  **дописать** к имеющемуся значению, а не заменить его.
  Веб по-прежнему работает с одного origin и CORS не использует.

Хост `app.mathlingo.space` в DNS не нужен — запросы к нему перехватывает
WebView. По рекомендации Tauri, если когда-нибудь заводить его в DNS, там
не должно быть ничего, кроме `/.well-known/assetlinks.json`.

## Идентичность и версии

| | |
|---|---|
| Имя | MathLingo |
| Пакет | `space.mathlingo.app` (отладочная сборка — `space.mathlingo.app.debug`, ставится рядом с релизной) |
| Версия | `0.1.0`, versionCode `1` (`bundle.android.versionCode`; без него Tauri вычислил бы 1000) |
| minSdk / targetSdk / compileSdk | 26 (Android 8.0) / 37 / 37 |
| Архитектуры | arm64-v8a (телефоны); x86_64 (эмулятор) — в отладочной сборке |
| Иконка | Чубзик из утверждённых `public/icons/app-icon.svg` и `app-icon-maskable.svg` (адаптивная: бирюзовый фон, Чубзик в безопасной зоне) |
| Заставка | системная (Android 12+): фон приложения + иконка; до 12 — фон окна |

### Тулчейн (проверенная связка)

| Компонент | Версия |
|---|---|
| Tauri (crate) / tauri-build / CLI / @tauri-apps/api | 2.13.1 / 2.8.1 / 2.13.1 / 2.13.0 |
| tauri-plugin-opener (crate / npm) | 2.7.3 / 2.7.3 |
| Rust | stable 1.100.1 (минимум 1.92), цели `aarch64-linux-android`, `x86_64-linux-android` |
| JDK | 21 (JBR из Android Studio подходит) |
| Android Gradle Plugin / Gradle / Kotlin | 9.5.2 / 9.9.2 / 2.2.10 (из шаблона Tauri 2.13) |
| Android SDK Platform / Build-Tools | 37 / 36.0.0 (Gradle докачивает сам) |
| NDK | 28.2.13676358 (r28c) |

Версии npm и crates закреплены точно (`=2.13.1`, `2.13.0`, …) и
зафиксированы в `package-lock.json` и `src-tauri/Cargo.lock`.

## Структура

```
mathlingo-frontend/
├── .env.android                 # сборка APK: VITE_PLATFORM=android, VITE_API_URL=https://mathlingo.space
├── .env.android-dev             # android:dev: только VITE_PLATFORM=android
├── src/platform/                # платформенный слой (см. выше)
├── tests/e2e/android-origin.cjs # сессия в модели origin'ов приложения (Chromium)
├── tests/e2e/android_origin_proxy.py
└── src-tauri/
    ├── Cargo.toml, Cargo.lock, build.rs
    ├── tauri.conf.json          # идентичность, хост, CSP, иконки, minSdk
    ├── capabilities/default.json# права фронтенда (минимум)
    ├── icons/                   # иконки из бренда
    ├── src/lib.rs               # оболочка, запрет навигации на чужие страницы
    ├── src/navigation.rs        # правило навигации (юнит-тесты без зависимостей)
    └── gen/android/             # проект Android Studio (в git — исходники и конфиг)
        └── app/src/main/
            ├── AndroidManifest.xml
            ├── java/space/mathlingo/app/MainActivity.kt
            └── res/             # иконки, темы, цвета, правила резервного копирования
```

В git не попадают (`.gitignore`): `dist-android/`, `src-tauri/target/`,
`gen/android/**/build`, `.gradle`, `local.properties`, `jniLibs`,
сгенерированные `tauri.*.gradle.kts`, `keystore.properties`, ключи, APK.

## Сборка

Однократно (macOS):

```bash
# Android Studio → SDK Manager: Android SDK Platform 37, Platform-Tools,
# Build-Tools, Command-line Tools, NDK (Side by side) 28.2.13676358
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export NDK_HOME="$ANDROID_HOME/ndk/28.2.13676358"
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh   # если Rust ещё нет
rustup target add aarch64-linux-android x86_64-linux-android
cd mathlingo-frontend && npm ci
```

Проект Android уже сгенерирован и лежит в git (`src-tauri/gen/android`),
`npm run android:init` нужен только для пересоздания с нуля (после него
вернуть правки из git: манифест, `MainActivity.kt`, `res/`).

| Команда (в `mathlingo-frontend/`) | Что делает |
|---|---|
| `npm run build:android` | только фронтенд для APK → `dist-android/` (вызывается автоматически) |
| `npm run android:dev` | режим разработки на устройстве/эмуляторе с горячей перезагрузкой (Vite в режиме `android-dev`: платформенный слой включён, API — с компьютера) |
| `npm run android:studio` | то же, с открытием проекта в Android Studio |
| `npm run android:build:debug` | отладочный APK, arm64 + x86_64 |
| `npm run android:build:release` | релизные APK и AAB (arm64); подпись — см. ниже |

Отладочный APK:
`src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`.

Открыть проект в Android Studio без dev-сервера: File → Open →
`mathlingo-frontend/src-tauri/gen/android`. Сборку из Studio Tauri ведёт
через свой Gradle-плагин (`rust`): CLI `tauri` должен быть доступен
(`npm ci` выполнен).

### Подпись релиза

Ключи в репозитории не хранятся и не создавались. Когда понадобится релиз:

```bash
keytool -genkey -v -keystore ~/mathlingo-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
cat > mathlingo-frontend/src-tauri/gen/android/keystore.properties <<'EOF'
storeFile=/Users/<вы>/mathlingo-upload.jks
storePassword=…
keyAlias=upload
password=…
EOF
```

`app/build.gradle.kts` подхватывает `keystore.properties`, если файл есть
(он в `.gitignore`); без него релиз собирается неподписанным
(`app-universal-release-unsigned.apk`), и его нельзя установить.

## Адрес API

| Сценарий | Фронтенд | API | Как |
|---|---|---|---|
| Веб, разработка | Vite :5173 | тот же хост, :8000 | как раньше (`src/config/apiBase.ts`) |
| Android, `android:dev` | Vite на компьютере, по сети | тот же хост, :8000 | автоматически, как вход с телефона по LAN (бэкенд `APP_ENV=local`) |
| Android, APK | из APK, `https://app.mathlingo.space` | `https://mathlingo.space` | `.env.android` + `connect-src` в `tauri.conf.json` |

Другой бэкенд для APK (стенд, туннель): `mathlingo-frontend/.env.android.local`
(в `.gitignore`) с `VITE_API_URL=https://…` **и** тот же адрес в
`connect-src` (например, через `tauri android build --config
'{"app":{"security":{"csp":{…}}}}'`). Условия работы сессии: API по HTTPS
на поддомене `mathlingo.space` (тот же сайт, что и приложение) и
`CORS_ORIGINS=https://app.mathlingo.space` на нём. Бэкенд на чужом домене
(например, `*.trycloudflare.com`) — другой сайт, кука не дойдёт: для него
используйте `android:dev`.

### Локальный бэкенд с телефона/эмулятора (`npm run android:dev`)

`tauri android dev` загружает фронтенд с Vite на компьютере, API — тот же
хост, порт 8000 (локальный режим бэкенда разрешает LAN-адреса на dev-портах):

```bash
cd mathlingo-backend && APP_ENV=local uvicorn main:app --host 0.0.0.0 --port 8000
cd mathlingo-frontend && npm run android:dev      # выберет устройство/эмулятор
```

* **Телефон в той же Wi-Fi-сети**: `npm run android:dev -- --host` — Tauri
  подставит в адрес dev-сервера сетевой адрес компьютера (при нескольких
  интерфейсах спросит; `--force-ip-prompt` — спросить всегда). Порты
  5173/8000 должны быть открыты во входящем фаерволе macOS.
* **Телефон по USB или эмулятор** — без сети, через ADB:
  ```bash
  adb reverse tcp:5173 tcp:5173
  adb reverse tcp:8000 tcp:8000
  npm run android:dev -- --host 127.0.0.1
  ```
  На устройстве `127.0.0.1:5173/8000` ведут на компьютер; адрес API фронт
  выводит из адреса страницы (`127.0.0.1:8000`).

Открытый HTTP разрешён **только в отладочной сборке**
(`usesCleartextTraffic=true` в debug, `false` в release — шаблон Tauri) и в
отладочной сборке же есть разрешение `ACCESS_LOCAL_NETWORK` (для dev-сервера
в LAN, Android 17). В исходниках нет LAN-адресов.

## Безопасность

* **Права Android**: только `INTERNET` (в debug ещё `ACCESS_LOCAL_NETWORK`
  от Tauri для dev-сервера и служебное `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`
  androidx — подписное, только для самого приложения). Нет камеры,
  микрофона, контактов, геолокации, хранилища, SMS, звонков. Нет аналитики,
  рекламы, фоновых служб.
* **Резервное копирование выключено** (`allowBackup=false`,
  `data_extraction_rules.xml`): хранилище кук WebView с токеном сессии не
  уходит в облачный бэкап и при переносе на другое устройство.
* **Права фронтенда** (`capabilities/default.json`, только для своего origin,
  удалённым страницам — ничего): слушатель кнопки «Назад», выход из
  приложения, открытие `https://*` во внешнем браузере. Своих команд Rust
  не объявляет, общего HTTP-прокси нет.
* **Навигация**: WebView грузит только `https://app.mathlingo.space` и
  внутренние `*.localhost` Tauri; чужие https-страницы открываются в
  системном браузере, прочие схемы (`intent:`, `file:`, `javascript:`)
  отбрасываются (`src-tauri/src/navigation.rs`, юнит-тесты). Ссылки на
  внешние сайты во фронтенде перехватываются тем же правилом.
* **CSP приложения** (`tauri.conf.json`) — как у веба
  (`mathlingo-backend/app/security.py`), плюс API и IPC Tauri в `connect-src`.
* **TLS** — стандартная проверка сертификатов WebView; исключений нет.
* **Токены** — только в HttpOnly-куке (JS её не видит); CSRF-токен — в
  памяти; в `localStorage` нет ни токенов, ни паролей (проверка AO8).
* **Веб не ослаблен**: кука, CSRF, CORS, заголовки — прежние;
  в `CORS_ORIGINS` добавляется один origin приложения.

## Поведение на Android

* **«Назад»**: открытое модальное окно закрывается (Escape; окно, которое
  по Escape не закрывается, при следующем нажатии не держит экран); из
  упражнения или игры — по второму нажатию за 2 с (подсказка внизу);
  с корневого экрана (лендинг, дашборд вошедшего) — выход по второму
  нажатию; иначе — шаг назад по истории, без истории — на корневой экран.
  С дашборда назад не ходим, поэтому петли «дашборд → вход → дашборд» нет.
* **Системные панели, вырез, клавиатура** — отступы содержимого
  (`MainActivity.kt`): страница не уходит под статус-бар, поле ввода не
  закрыто клавиатурой (WebView сжимается).
* **Сеть**: нет сети — плашка внизу; сервер не отвечает — плашка с кнопкой
  «Попробовать снова»; при появлении сети сессия перепроверяется.
* **Фон**: WebView ставится на паузу (Tauri), CSS-анимации — тоже
  (`html.app-hidden`), цикл движения Чубзика стоит (requestAnimationFrame
  в фоне не вызывается). После 30 с в фоне сессия перепроверяется
  (`GET /api/me`): истекла или вышли на другом устройстве — экран входа.
* **Перезапуск/выгрузка процесса**: кука постоянная (`max_age`), при уходе
  в фон сбрасывается на диск — сессия восстанавливается.
* **Язык и тема**: по умолчанию — язык и тема устройства; явный выбор в
  аккаунте важнее (существующая логика веба, без второй системы).
* **Чубзик**: движок не менялся; поведение в System WebView на устройстве
  ещё не проверено (см. ограничения).

## Проверка

Сделано в среде разработки (Linux aarch64, без KVM и USB):

| Что | Результат |
|---|---|
| `tsc -b`, `eslint .`, `vitest run` | чисто / 0 ошибок (9 прежних предупреждений) / 1318 из 1318 |
| Веб-сборка до/после | тот же набор чанков, кода Tauri в веб-бандле нет |
| `cargo fmt --check`, юнит-тесты правила навигации | чисто; 3/3 |
| Сборка Rust для `aarch64-linux-android`, `x86_64-linux-android` | собирается |
| Отладочный APK | 74,8 МБ, arm64-v8a + x86_64 |
| Релиз без подписи | APK 10,9 МБ, AAB 9,0 МБ, arm64-v8a |
| Итоговый манифест | только перечисленные выше права; cleartext — только debug |
| `tests/e2e/android-origin.cjs` (Chromium, модель origin'ов) | 10/10; без `CORS_ORIGINS` на сервере — 4/10 (контроль) |

**Не проверено (нужен телефон или эмулятор)**: установка и запуск,
отрисовка и производительность в Android System WebView, кнопка «Назад»,
клавиатура, отступы, жизненный цикл, сеть, Чубзик на устройстве.

## Установка на телефон

```bash
adb devices                                   # телефон с включённой отладкой по USB
adb install -r mathlingo-frontend/src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
adb shell am start -n space.mathlingo.app.debug/space.mathlingo.app.MainActivity
adb logcat | grep -iE "mathlingo|chromium|tauri"   # журнал
adb uninstall space.mathlingo.app.debug       # удалить
```

Отладка страницы: Chrome на компьютере → `chrome://inspect/#devices`
(отладочная сборка разрешает удалённую отладку WebView).

Перед проверкой входа на телефоне бэкенд по `https://mathlingo.space`
должен быть развёрнут с `CORS_ORIGINS=https://app.mathlingo.space`
(уже в `docker-compose.prod.yml`/`render.yaml`, нужна выкладка).

## Ограничения

* Не запускалось на устройстве и эмуляторе (нет KVM/USB в среде сборки).
* Прод-бэкенд на момент работы не ответил (`mathlingo.space` — таймаут,
  `www` → 301 на него); вход в APK заработает после выкладки с
  `CORS_ORIGINS`.
* Модальные окна закрываются кнопкой «Назад» через Escape; окна без
  обработчика Escape не закрываются, но и не держат экран.
* Офлайн-режима нет: без сети — плашка и повтор.
* Релиз не подписан (ключей нет); Google Play — вне фазы.
* Desktop/iOS — вне фазы (в `tauri.conf.json` только то, что нужно Android).

## Если что-то не так

| Симптом | Причина / что делать |
|---|---|
| Вход не проходит, в журнале CORS | на бэкенде нет `CORS_ORIGINS=https://app.mathlingo.space` |
| Вход проходит, но сразу снова экран входа | API не на `mathlingo.space`/его поддомене или не HTTPS — кука не того сайта |
| Запросы блокирует CSP | адрес API не в `connect-src` (`tauri.conf.json`) |
| `android:dev` не видит dev-сервер | телефон в другой сети / фаервол; используйте `adb reverse` |
| `NDK not found` | `NDK_HOME` не задан или версия NDK другая |
| Gradle: `Unsupported class file major version` | JDK не 21 (`JAVA_HOME`) |
| Отладочный APK не ставится поверх | другой ключ подписи — `adb uninstall space.mathlingo.app.debug` |
