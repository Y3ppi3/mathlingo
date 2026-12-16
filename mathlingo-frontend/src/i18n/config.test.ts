import { afterAll, describe, expect, it } from 'vitest';
import i18n, { changeLocale } from './config';

describe('changeLocale', () => {
    afterAll(async () => { await changeLocale('ru'); });

    it('лениво подгружает язык и меняет <html lang>', async () => {
        await changeLocale('de');
        expect(i18n.language).toBe('de');
        expect(document.documentElement.lang).toBe('de');
        expect(i18n.t('navigation:games')).toBe('Spiele');
    });

    it('zh-Hans: формы множественного числа и lang', async () => {
        await changeLocale('zh-Hans');
        expect(document.documentElement.lang).toBe('zh-Hans');
        expect(i18n.t('dashboard:days', { count: 3 })).toBe('3 天');
    });

    it('русские формы множественного числа', async () => {
        await changeLocale('ru');
        const forms = [1, 2, 5, 21].map((count) => i18n.t('dashboard:days', { count }));
        expect(new Set(forms).size).toBeGreaterThanOrEqual(3);
    });

    it('побеждает последний запрос при быстрых переключениях', async () => {
        const a = changeLocale('en');
        const b = changeLocale('de');
        const c = changeLocale('zh-Hans');
        await Promise.all([a, b, c]);
        expect(i18n.language).toBe('zh-Hans');
        expect(document.documentElement.lang).toBe('zh-Hans');
    });

    it('неизвестный ключ — запасной русский, а не пустая строка', async () => {
        await changeLocale('en');
        expect(i18n.t('common:appName')).toBe('MathLingo');
    });
});

describe('обнаружение пропущенных ключей', () => {
    it('о ключе без перевода сообщает в консоль один раз и возвращает сам ключ', async () => {
        const { vi } = await import('vitest');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const key = 'common:__definitely_missing_key__' as never;
            expect(i18n.t(key)).toBe('__definitely_missing_key__');
            i18n.t(key);
            const calls = warn.mock.calls.filter((c) => String(c[0]).includes('__definitely_missing_key__'));
            expect(calls).toHaveLength(1);
        } finally {
            warn.mockRestore();
        }
    });
});
