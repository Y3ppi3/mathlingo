# Браузерные сценарии (локально)

Сценарии работают только с локальным стендом: `lib.cjs` отказывается от любого
адреса, кроме `127.0.0.1` или `localhost`. Стенд использует временную SQLite,
fakeredis, случайный `SECRET_KEY` и пакет заданий `content_packs/sample.ndjson`.
Тестовые пользователи создаются при запуске, это вымышленные учётки.

## Один раз (из корня репозитория)

```bash
cd mathlingo-frontend
npm install
npm i --no-save puppeteer-core   # не попадает в package.json
cd ../mathlingo-backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt   # fakeredis — из dev
cd ..
```

Нужен установленный Chrome или Chromium. Путь передаётся в `CHROME_PATH`, на
macOS обычно
`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.

## Прогон

Терминал 1, из корня репозитория: сборка и стенд.

```bash
(cd mathlingo-frontend && npm run build)
cd mathlingo-backend
source .venv/bin/activate
E2E_DB_DIR="$(mktemp -d)" E2E_DIST=../mathlingo-frontend/dist python ../mathlingo-frontend/tests/e2e/local_stand.py
#   → MathLingo e2e stand: http://127.0.0.1:8765   (Ctrl+C — остановить)
```

Терминал 2, из корня репозитория: сценарии.

```bash
cd mathlingo-frontend/tests/e2e
export CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
for f in auth-regression cookie-consent locale-sync assistant mascot-journey mascot-motion i18n-matrix; do node "$f.cjs"; done
```

Порт стенда меняется через `E2E_PORT`; тогда сценариям нужен `BASE_URL=http://127.0.0.1:<порт>`. Каталог для скриншотов — через `OUT_DIR`
(по умолчанию `output/`, он в `.gitignore`). Перед каждым полным прогоном
перезапускайте стенд со свежей базой: сценарии меняют язык и аватары
тестовых пользователей.

| Сценарий | Что проверяет |
|---|---|
| `auth-regression.cjs` | вход и выход, меню профиля, аватар и запасной инициал, очистка старых ключей при сохранении настроек |
| `cookie-consent.cjs` | баннер, окно, отсутствие Google Fonts до согласия, применение без перезагрузки, отзыв, фокус |
| `locale-sync.cjs` | приоритет языков, запись в аккаунт, перенос на новое устройство |
| `assistant.cjs` | 4 уровня подсказок, отсутствие ответа в видимом тексте, предложение после ошибок, сброс при смене задания и выходе |
| `mascot-journey.cjs` | Чубзик 2.0: один персонаж на лендинге (hero → демо → возможности → призыв → шапка и обратно) и на дашборде (приветствие ↔ шапка), точность ±2 px в покое, монотонность, CLS, кликабельность логотипа, «уменьшить движение», интерактивное демо без API, «Мой Чубзик» (черновик, сохранение, ошибка, выход, другой аккаунт), favicon, режим проверки знаний |
| `mascot-motion.cjs` | качество движения Чубзика на 1440/768/375 px (85 проверок `MM-…`, плюс `MM-L13`): рывки и телепорты, отставание от прокрутки, переключения туда-обратно у границ секций, перелёты через пол-окна, перекрытие текста и кнопок, скачки размера, устаревшие координаты при входе → дашборд (процессор ×4, API +400 мс), «уменьшить движение», длинные задачи и пропуски кадров. `MOTION_WIDTHS=1440`, `MOTION_REPORT_ONLY=1` (только замер, без вердикта — для сравнения со старой сборкой); итог — `mascot-motion-<MOTION_TAG>.json` |
| `motion-probe.cjs` | не сценарий: запись кадров (rAF + замер после отрисовки) и метрики для `mascot-motion.cjs` |
| `mascot-record.cjs` | не проверка: записи движения (CDP screencast) по сценариям `landing-journey`, `landing-journey-375`, `landing-rapid`, `landing-boundary`, `login-dashboard`, `dashboard-header`, `greeting`, `demo-reactions` в `output/chubzik-motion/frames/`; GIF — `python3 frames-to-gif.py <папка> <out.gif>` (нужен Pillow; кадры пересчитываются на сетку 40 мс по `times.txt`) |
| `admin-security.cjs` | MFA сотрудника и повторный вход: окно «Подтвердите вход» с повтором действия, включение TOTP, вход кодом восстановления и кодом приложения, выключение. Стенд: `ADMIN_REAUTH_SECONDS=3 AI_SECRETS_KEYS=v1:<base64 32 байта>`; идёт ~1,5 мин (ждёт смены 30-секундного шага) |
| `appearance.cjs` | Оформление (docs/APPEARANCE.md): 12 сочетаний схема × стиль, отсутствие вспышки до React, смена схемы ОС на лету, уменьшение движения и прозрачности, игры без размытия, переключатель в меню/мобильном меню/шапке админки, изоляция аккаунтов (A → выход → гость → B), перенос между устройствами, настройки сотрудника. Любой другой сценарий под стилем: `E2E_APPEARANCE='{"style":"glass"}'`. В конце сбрасывает оформление аккаунтов (`DELETE /api/me/appearance`) и проверяет это — порядок запуска с другими сценариями не важен |
| `i18n-matrix.cjs` | 4 языка × 2 темы × 375/768/1440 px: `lang`, отсутствие горизонтальной прокрутки и сырых ключей, скриншоты |

Строки `NOTE` — наблюдения, а не ошибки. Например, остатки кириллицы из
содержимого базы на не-ru языках.

`local_stand.py` поднимает лимиты частоты входа **только для этого стенда**:
сценарии входят десятки раз подряд. Боевые значения не меняются.
