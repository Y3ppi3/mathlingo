// Баннер, окно настроек и точка входа в футере в jsdom.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Футер содержит выбор языка; провайдер языка здесь не нужен.
vi.mock('../../i18n/localeContext', () => ({ useLocale: () => ({ locale: 'ru', setLocale: vi.fn() }) }));

import { CookieConsentProvider } from './CookieConsent';
import SiteFooter from '../../components/layout/SiteFooter';
import { CONSENT_STORAGE_KEY, CONSENT_VERSION } from './consent';
import { disableExternalFont, isExternalFontEnabled } from './externalFonts';
import { changeLocale } from '../../i18n/config';
import { SUPPORTED_LOCALES } from '../../i18n/locales';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function mount() {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root.render(<MemoryRouter><CookieConsentProvider><SiteFooter /></CookieConsentProvider></MemoryRouter>);
    });
}
function unmount() {
    act(() => root.unmount());
    container.remove();
}
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function click(id: string) {
    await act(async () => { q(id)!.click(); });
}
const stored = () => JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? 'null');

beforeEach(async () => {
    localStorage.clear();
    disableExternalFont();
    await changeLocale('ru');
});
afterEach(() => unmount());

describe('cookie consent', () => {
    it('первый визит: баннер с тремя действиями, внешний шрифт не загружен', async () => {
        await mount();
        expect(q('cookie-banner')).not.toBeNull();
        for (const id of ['cookie-accept', 'cookie-reject', 'cookie-settings']) expect(q(id)).not.toBeNull();
        expect(isExternalFontEnabled()).toBe(false);
        expect(document.querySelector('link[href*="fonts.googleapis"]')).toBeNull();
    });

    it('«Принять все» и «Отклонить» — кнопки одинакового вида', async () => {
        await mount();
        expect(q('cookie-accept')!.className).toBe(q('cookie-reject')!.className);
    });

    it('«Принять все» включает шрифт сразу и сохраняется', async () => {
        await mount();
        await click('cookie-accept');
        expect(q('cookie-banner')).toBeNull();
        expect(isExternalFontEnabled()).toBe(true);
        expect(stored()).toMatchObject({ version: CONSENT_VERSION, categories: { externalFonts: true } });
        unmount();
        await mount();
        expect(q('cookie-banner')).toBeNull();
    });

    it('«Только обязательные» — шрифт не грузится, баннер не возвращается', async () => {
        await mount();
        await click('cookie-reject');
        expect(isExternalFontEnabled()).toBe(false);
        expect(stored().categories).toEqual({ externalFonts: false });
        unmount();
        await mount();
        expect(q('cookie-banner')).toBeNull();
    });

    it('настройки по категориям: выключено по умолчанию, сохраняется выбор', async () => {
        await mount();
        await click('cookie-settings');
        const toggle = q('cookie-toggle-externalFonts') as HTMLInputElement;
        expect(q('cookie-modal')).not.toBeNull();
        expect(toggle.checked).toBe(false);
        await act(async () => { toggle.click(); });
        await click('cookie-modal-save');
        expect(q('cookie-modal')).toBeNull();
        expect(stored().categories).toEqual({ externalFonts: true });
        expect(isExternalFontEnabled()).toBe(true);
    });

    it('отзыв согласия из футера применяется сразу, фокус возвращается', async () => {
        await mount();
        await click('cookie-accept');
        const footerButton = q('footer-cookie-settings')!;
        footerButton.focus();
        await click('footer-cookie-settings');
        expect((q('cookie-toggle-externalFonts') as HTMLInputElement).checked).toBe(true);
        await click('cookie-modal-reject');
        expect(isExternalFontEnabled()).toBe(false);
        expect(stored().categories).toEqual({ externalFonts: false });
        expect(document.activeElement).toBe(footerButton);
    });

    it('Esc закрывает окно без изменения решения', async () => {
        await mount();
        await click('cookie-reject');
        await click('footer-cookie-settings');
        await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
        expect(q('cookie-modal')).toBeNull();
        expect(stored().categories).toEqual({ externalFonts: false });
    });

    it('новая версия политики — баннер показывается снова', async () => {
        localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ version: CONSENT_VERSION - 1, decidedAt: '2026-01-01', categories: { externalFonts: true } }));
        await mount();
        expect(q('cookie-banner')).not.toBeNull();
        expect(isExternalFontEnabled()).toBe(false);
    });

    it('не трогает cookie сессии и чужие ключи хранилища', async () => {
        document.cookie = 'csrf_probe=1; path=/';
        localStorage.setItem('theme', 'dark');
        localStorage.setItem('mathlingo.locale', 'de');
        await mount();
        await click('cookie-accept');
        await click('footer-cookie-settings');
        await click('cookie-modal-reject');
        expect(document.cookie).toContain('csrf_probe=1');
        expect(localStorage.getItem('theme')).toBe('dark');
        expect(localStorage.getItem('mathlingo.locale')).toBe('de');
        expect(Object.keys(stored())).toEqual(['version', 'decidedAt', 'categories']);
        document.cookie = 'csrf_probe=; path=/; max-age=0';
    });

    it.each(SUPPORTED_LOCALES)('%s: баннер переведён', async (locale) => {
        await changeLocale(locale);
        await mount();
        const text = q('cookie-banner')!.textContent ?? '';
        expect(text).not.toMatch(/banner\.|{{/);
        if (locale !== 'ru') expect(text).not.toMatch(/[А-Яа-яЁё]/);
    });
});
