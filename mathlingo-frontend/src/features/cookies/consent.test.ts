import { afterEach, describe, expect, it } from 'vitest';
import initScript from '../../../public/consent-init.js?raw';
import { CONSENT_STORAGE_KEY, CONSENT_VERSION, readConsent, writeConsent } from './consent';
import { FONT_LINK_ID, FONT_STYLESHEET_URL, disableExternalFont, enableExternalFont, isExternalFontEnabled } from './externalFonts';

afterEach(() => {
    localStorage.clear();
    disableExternalFont();
});

describe('запись согласия', () => {
    it('хранит только версию, дату без времени и известные категории', () => {
        writeConsent({ externalFonts: true, tracking: true } as never, new Date('2026-12-15T13:45:00Z'));
        const raw = JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY)!);
        expect(raw).toEqual({ version: CONSENT_VERSION, decidedAt: '2026-12-15', categories: { externalFonts: true } });
    });

    it('другая версия, повреждённая или неполная запись — решения нет', () => {
        for (const bad of [
            '{"version":0,"categories":{"externalFonts":true}}',
            '{"version":1}',
            '{"version":1,"categories":{"externalFonts":"yes"}}',
            'not json',
        ]) {
            localStorage.setItem(CONSENT_STORAGE_KEY, bad);
            expect(readConsent(), bad).toBeNull();
        }
    });
});

describe('внешний шрифт', () => {
    it('подключается и отключается без дублей', () => {
        enableExternalFont();
        enableExternalFont();
        expect(document.querySelectorAll(`#${FONT_LINK_ID}`)).toHaveLength(1);
        disableExternalFont();
        expect(isExternalFontEnabled()).toBe(false);
        expect(document.querySelector('link[href*="fonts.g"]')).toBeNull();
    });
});

describe('public/consent-init.js', () => {
    const run = () => new Function(initScript)();

    it('константы совпадают с модулями приложения', () => {
        expect(initScript).toContain(`'${CONSENT_STORAGE_KEY}'`);
        expect(initScript).toContain(`CONSENT_VERSION = ${CONSENT_VERSION};`);
        expect(initScript).toContain(`'${FONT_LINK_ID}'`);
        expect(initScript).toContain(`'${FONT_STYLESHEET_URL}'`);
    });

    it('без согласия ничего не грузит', () => {
        run();
        expect(isExternalFontEnabled()).toBe(false);
        writeConsent({ externalFonts: false });
        run();
        expect(isExternalFontEnabled()).toBe(false);
    });

    it('согласие старой версии не действует', () => {
        localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ version: CONSENT_VERSION + 1, categories: { externalFonts: true } }));
        run();
        expect(isExternalFontEnabled()).toBe(false);
    });

    it('при действующем согласии подключает шрифт до старта React', () => {
        writeConsent({ externalFonts: true });
        run();
        expect(isExternalFontEnabled()).toBe(true);
    });
});
