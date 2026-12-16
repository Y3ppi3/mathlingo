import { afterEach, describe, expect, it } from 'vitest';
import {
    LOCALE_STORAGE_KEY, matchBrowserLocale, readStoredLocale, resolveLocale, writeStoredLocale,
} from './locales';

describe('matchBrowserLocale', () => {
    it.each([
        ['ru-RU', 'ru'], ['en-GB', 'en'], ['en', 'en'], ['de-AT', 'de'],
        ['zh', 'zh-Hans'], ['zh-CN', 'zh-Hans'], ['zh-SG', 'zh-Hans'], ['zh-Hans-CN', 'zh-Hans'],
    ])('%s → %s', (tag, expected) => {
        expect(matchBrowserLocale(tag)).toBe(expected);
    });

    it.each(['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW', 'fr-FR', 'uk', ''])(
        'не сопоставляет %s (традиционное письмо и неподдерживаемые языки)', (tag) => {
            expect(matchBrowserLocale(tag)).toBeNull();
        });
});

describe('resolveLocale — порядок приоритета', () => {
    it('явный выбор важнее аккаунта, устройства и браузера', () => {
        expect(resolveLocale({ explicit: 'de', account: 'en', stored: 'zh-Hans', browser: ['ru'] })).toBe('de');
    });
    it('язык аккаунта важнее сохранённого на устройстве', () => {
        expect(resolveLocale({ account: 'en', stored: 'de', browser: ['zh'] })).toBe('en');
    });
    it('сохранённый язык важнее браузера', () => {
        expect(resolveLocale({ stored: 'de', browser: ['en-US'] })).toBe('de');
    });
    it('первый подходящий язык браузера', () => {
        expect(resolveLocale({ browser: ['fr-FR', 'zh-TW', 'de-DE', 'en'] })).toBe('de');
    });
    it('по умолчанию — русский', () => {
        expect(resolveLocale({})).toBe('ru');
        expect(resolveLocale({ browser: ['fr', 'zh-HK'] })).toBe('ru');
    });
    it('игнорирует мусорные значения', () => {
        expect(resolveLocale({ account: 'xx' as never, stored: 'yy' as never })).toBe('ru');
    });
});

describe('хранение языка гостя', () => {
    afterEach(() => localStorage.clear());
    it('сохраняет и читает только поддерживаемые языки', () => {
        writeStoredLocale('zh-Hans');
        expect(readStoredLocale()).toBe('zh-Hans');
        localStorage.setItem(LOCALE_STORAGE_KEY, 'klingon');
        expect(readStoredLocale()).toBeNull();
    });
});
