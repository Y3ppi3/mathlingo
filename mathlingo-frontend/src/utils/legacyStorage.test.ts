import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_LOCAL_STORAGE_KEYS, purgeLegacyUserStorage } from './legacyStorage';

describe('purgeLegacyUserStorage', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        vi.restoreAllMocks();
    });

    it('удаляет все известные устаревшие ключи профиля и сессии', () => {
        localStorage.setItem('mathlingo_user_data', JSON.stringify({ id: 1, email: 'a@example.com', avatarId: 3 }));
        localStorage.setItem('mathlingo_update_lock', '123');
        localStorage.setItem('user_id', '1');
        localStorage.setItem('user_username', 'alice');
        localStorage.setItem('user_email', 'a@example.com');
        localStorage.setItem('user_avatar_id', '3');
        localStorage.setItem('mathlingo_auth_token', 'dev_token');
        localStorage.setItem('userId', '1');
        localStorage.setItem('username', 'alice');
        sessionStorage.setItem('user_display_data', '{"username":"alice"}');

        purgeLegacyUserStorage();

        for (const key of LEGACY_LOCAL_STORAGE_KEYS) expect(localStorage.getItem(key)).toBeNull();
        expect(sessionStorage.getItem('user_display_data')).toBeNull();
    });

    it('не трогает несвязанные настройки (тема, язык, согласие на cookie, гайды игр)', () => {
        const keep: Record<string, string> = {
            theme: 'dark',
            'mathlingo.locale': 'de',
            'mathlingo.cookieConsent': '{"version":1}',
            'mathlingo.assistant': '{"proactive":false}',
            'game-guide-seen:speedMath': 'done',
        };
        for (const [k, v] of Object.entries(keep)) localStorage.setItem(k, v);
        localStorage.setItem('mathlingo_user_data', '{}');

        purgeLegacyUserStorage();

        for (const [k, v] of Object.entries(keep)) expect(localStorage.getItem(k)).toBe(v);
        expect(localStorage.length).toBe(Object.keys(keep).length);
    });

    it('не вызывает localStorage.clear()', () => {
        const clear = vi.spyOn(Storage.prototype, 'clear');
        purgeLegacyUserStorage();
        expect(clear).not.toHaveBeenCalled();
    });

    it('не падает, если storage недоступен', () => {
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('SecurityError'); });
        expect(() => purgeLegacyUserStorage()).not.toThrow();
    });
});
