// src/utils/legacyStorage.ts
//
// Очистка данных пользователя, которые старые версии клиента оставляли в
// браузере. Сейчас профиль живёт только в памяти (AuthContext) и приходит
// из GET /api/me; эти ключи больше никто не читает и не пишет.
//
// Удаляются ТОЛЬКО перечисленные ключи — никакого localStorage.clear():
// там же лежат настройки, которые нужно сохранить (тема, язык, согласие на
// cookie, «гайд игры просмотрен»).

/** localStorage: кеш профиля из бывшего utils/LocalUserStorage.ts. */
const LEGACY_PROFILE_KEYS = [
    'mathlingo_user_data',   // JSON {id, username, email, avatarId}
    'mathlingo_update_lock', // lock-ключ обновления кеша
    'user_id',
    'user_username',
    'user_email',
    'user_avatar_id',
] as const;

/** localStorage: прочие ключи старой клиентской сессии. */
const LEGACY_SESSION_KEYS = [
    'mathlingo_auth_token',  // заглушка 'dev_token' из dev-ветки login()
    'userId',                // бывшие utils/auth.ts login()/register()
    'username',
] as const;

/** sessionStorage: «отображаемые данные» бывшего saveLocalUserData. */
const LEGACY_SESSION_STORAGE_KEYS = ['user_display_data'] as const;

export const LEGACY_LOCAL_STORAGE_KEYS: readonly string[] = [...LEGACY_PROFILE_KEYS, ...LEGACY_SESSION_KEYS];
export const LEGACY_SESSION_STORAGE_KEYS_LIST: readonly string[] = LEGACY_SESSION_STORAGE_KEYS;

/** Удаляет устаревшие данные пользователя. Безопасна при недоступном storage. */
export function purgeLegacyUserStorage(): void {
    try {
        for (const key of LEGACY_LOCAL_STORAGE_KEYS) localStorage.removeItem(key);
    } catch {
        // storage заблокирован (приватный режим, политика браузера) — нечего чистить.
    }
    try {
        for (const key of LEGACY_SESSION_STORAGE_KEYS) sessionStorage.removeItem(key);
    } catch {
        // то же
    }
}
