# Айдентика MathLingo (Чубзик V2)

Бренд внедрён в приложение: шапка, favicon, иконки приложения и манифест
используют Чубзика V2. Концепции логотипа фазы 1 (A, B, C) сохранены в архиве.

## Источник формы

Эталоны владельца лежат в `mathlingo-frontend/src/assets/reference/`: листы
маскота, эмоции, вариации цвета и стиля, упрощённые иконки, словесный знак с
изогнутым бирюзовым подчёркиванием, спецификация
`mathlingo-chubzik-implementation.md` и прототип
`chubzik-interaction-reference.html`. Код их не импортирует, в `dist` они не
попадают. Это около 6,5 МБ PNG/GIF/HTML; рекомендуется не коммитить их
автоматически, а решить отдельно (например, перенести в `docs/brand/reference/`).

## Логотип в шапке

`src/components/brand/Wordmark.tsx` + место Чубзика (`MascotAnchor id="header"`)
в `Navbar`:

* «Math» — тёмно-синий `#12304F`, «Lingo» — бирюзовый `#0E9488`; в тёмной
  теме `#EAF3F7` и `#3DD5C7`. Под «Lingo» — изогнутое подчёркивание (SVG,
  `currentColor`, без inline-стилей).
* Знак не зависит от настроек ученика; Чубзик рядом — в выбранных палитре и
  стиле.
* Ссылка доступна (`aria-label`), клик проходит сквозь слой Чубзика.
  Маршрутизация BUG-001 сохранена: гость → `/`, вошедший → `/dashboard`, пока
  сессия проверяется — клик ничего не делает (`auth-regression.cjs`, 22/22).
* На узких экранах (< 420 px) у гостя текст знака скрыт визуально и остаётся
  для экранных дикторов — как в фазе 1; Чубзик виден.
* Остальной интерфейс не перекрашивался: фирменный indigo кнопок и ссылок
  остался.
* Футер: словесный знак без отдельного Чубзика (иначе внизу лендинга было бы
  два персонажа).

## Favicon и иконки

| Файл | Что |
|---|---|
| `public/favicon.svg` | упрощённая голова, классическая палитра (2,6 КБ) |
| `public/favicon-32.png` | запасной PNG |
| `public/apple-touch-icon.png` | 180 × 180 |
| `public/icons/icon-192.png`, `icon-512.png` | иконки манифеста |
| `public/icons/icon-maskable-512.png` | maskable, знак в безопасной зоне |
| `public/icons/app-icon*.svg` | исходники иконок |
| `public/manifest.webmanifest` | имя, цвета, иконки |

Ссылки — в `index.html`. Прежние `favicon.svg`/`favicon.png` перемещены в
`src/assets/mascot/legacy/v1/public/`.

### Персональный favicon

`src/features/mascot/DynamicFavicon.tsx`: у вошедшего ученика с
неклассическими палитрой или стилем SVG-иконка вкладки — его Чубзик.

* Разметку даёт скрытый статичный экземпляр того же рендерера; палитра и
  стиль — id из закрытого списка, пользовательские строки в SVG не попадают.
* Иконка ставится как `data:image/svg+xml` (с `xmlns`, иначе браузер не
  рисует отдельный SVG). CSP уже разрешает `img-src data:` и не менялся.
  Object URL не создаются — нечего освобождать, кеш не растёт.
* Выход, смена аккаунта, классический вид — исходный `/favicon.svg`. После
  входа выбор аккаунта возвращается (проверено в браузере, `MJ-F01…F04`).
* Ограничения: PNG-запасной, `apple-touch-icon`, иконки манифеста, ярлыки ОС,
  закреплённые вкладки и кеш некоторых браузеров остаются статичными
  (классический Чубзик). Проверено только в Chromium; Safari и Firefox не
  проверялись. Универсальной динамической иконки нет.

## Генерация

```bash
cd mathlingo-frontend
npx vite-node scripts/export-brand.tsx          # SVG: public/ и docs/brand/v2/
# PNG — через установленный Chrome; puppeteer-core вне проекта:
npm i --prefix /tmp/icon-tools puppeteer-core
NODE_PATH=/tmp/icon-tools/node_modules \
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
node scripts/render-icons.cjs
```

`docs/brand/v2/`: 40 выражений, 9 палитр, 8 стилей, иконки во всех палитрах,
словесный знак и горизонтальный логотип (светлый, тёмный, моно). Надпись в SVG —
живой текст Nunito с округлыми системными запасными; для печати и вывесок её
нужно перевести в кривые.

## Архив V1

* `docs/brand/legacy/v1/` — листы Чубзика V1, концепции A (Mascot),
  B (Monogram), C (Line), иконки и страница сравнения `index.html` фазы 1.
* `scripts/legacy/export-brand-v1.tsx` + `v1-palettes.ts` — генератор
  концепций (пишет в `docs/brand/legacy/v1/`).
* `src/assets/mascot/legacy/v1/` — прежние логотипы и favicon приложения.
* `public/logo.png` остался на месте: его показывает `README.md`.
