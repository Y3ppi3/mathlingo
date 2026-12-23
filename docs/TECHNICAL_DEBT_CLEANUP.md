# Очистка технического долга: локальный кеш профиля

## Что было

`mathlingo-frontend/src/utils/LocalUserStorage.ts` хранил копию профиля (id, имя,
email, аватар) в `localStorage`/`sessionStorage` и «синхронизировал» её с
сервером. Источником правды уже был `AuthContext` (профиль из `GET /api/me`),
поэтому кеш был вторым, рассинхронизирующимся источником и держал email
ученика в хранилище браузера.

## Удалённые функции

| Функция | Где использовалась | Чем заменена |
|---|---|---|
| `saveLocalUserData` | вход, регистрация, сохранение профиля | ничем: профиль в памяти `AuthContext` |
| `updateLocalUserData` | смена имени/аватара | `AuthContext.refreshUser()` / ответ API |
| `getLocalUserData` | Navbar, UserMenu, AvatarSelector, страницы профиля | `useAuth()` / `useUser()` |
| `initUserDataSync` | `main.tsx` | ничем (синхронизировать больше нечего) |

Файлы `src/utils/LocalUserStorage.ts` и `src/utils/LocalUserStorage.test.ts`
удалены. Тесты (3 шт.) проверяли только удалённый кеш. Их заменяет
`src/utils/legacyStorage.test.ts`: он проверяет, что старые ключи удаляются, а
чужие остаются.

## Что сохранено: очистка старых данных

`src/utils/legacyStorage.ts` → `purgeLegacyUserStorage()` вызывается при старте
приложения и при выходе. Удаляет **только явно перечисленные ключи**:

* `localStorage`: `mathlingo_user_data`, `mathlingo_update_lock`, `user_id`,
  `user_username`, `user_email`, `user_avatar_id`, `mathlingo_auth_token`,
  `userId`, `username`;
* `sessionStorage`: `user_display_data`.

`localStorage.clear()` не вызывается нигде. Тема (`theme`), язык
(`mathlingo.locale`), согласие на cookie (`mathlingo.cookieConsent`) и
настройки помощника (`mathlingo.assistant`) переживают выход. Это проверяют
unit-тест `src/utils/legacyStorage.test.ts` и браузерная проверка SET-001 в
`tests/e2e/auth-regression.cjs`. Отсутствие старых ключей после выхода
проверяет AVT-006.

## Архитектура не менялась

`AuthContext` остался единственным источником профиля. Сессия по-прежнему
хранится в httpOnly-cookie, CSRF работает как раньше. Попутно исправлено
повторное открытие меню профиля при клике по аватару (`UserMenu.tsx`).
