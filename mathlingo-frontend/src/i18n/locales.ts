// src/i18n/locales.ts
//
// Единый список поддерживаемых языков интерфейса и правила выбора языка.
// Чистый модуль без i18next/React — его используют конфиг i18n, провайдер
// языка, тесты и (через тот же список) валидация на бэкенде.

export const SUPPORTED_LOCALES = ['ru', 'en', 'de', 'zh-Hans'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'ru';

/** Названия языков — всегда на самом языке, без флагов. */
export const LOCALE_NATIVE_NAMES: Record<Locale, string> = {
    ru: 'Русский',
    en: 'English',
    de: 'Deutsch',
    'zh-Hans': '简体中文',
};

/** Ключ localStorage для языка гостя. Не персональные данные. */
export const LOCALE_STORAGE_KEY = 'mathlingo.locale';

export function isLocale(value: unknown): value is Locale {
    return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * Сопоставляет тег языка браузера (BCP 47) с поддерживаемой локалью.
 * Китайский: поддерживается только упрощённое письмо — zh, zh-CN, zh-SG,
 * zh-Hans*; zh-TW, zh-HK, zh-MO и zh-Hant* сюда НЕ попадают.
 */
export function matchBrowserLocale(tag: string): Locale | null {
    const lower = tag.trim().toLowerCase();
    if (!lower) return null;
    if (lower.startsWith('zh')) {
        if (/^zh(-hans)?(-|$)/.test(lower) && !/-(tw|hk|mo)(-|$)/.test(lower) && !lower.includes('hant')) {
            return 'zh-Hans';
        }
        return null;
    }
    const base = lower.split('-')[0];
    return isLocale(base) ? base : null;
}

export interface LocaleSources {
    /** Явный выбор в текущей сессии (меню, футер). */
    explicit?: Locale | null;
    /** Сохранённый в аккаунте язык (GET /api/me → locale). */
    account?: Locale | null;
    /** Сохранённый на устройстве язык гостя. */
    stored?: Locale | null;
    /** navigator.languages. */
    browser?: readonly string[];
}

/**
 * Порядок приоритета (INTERNATIONALIZATION.md):
 * явный выбор → язык аккаунта → язык, сохранённый на устройстве →
 * язык браузера → русский.
 */
export function resolveLocale(sources: LocaleSources): Locale {
    if (sources.explicit && isLocale(sources.explicit)) return sources.explicit;
    if (sources.account && isLocale(sources.account)) return sources.account;
    if (sources.stored && isLocale(sources.stored)) return sources.stored;
    for (const tag of sources.browser ?? []) {
        const match = matchBrowserLocale(tag);
        if (match) return match;
    }
    return DEFAULT_LOCALE;
}

export function readStoredLocale(): Locale | null {
    try {
        const value = localStorage.getItem(LOCALE_STORAGE_KEY);
        return isLocale(value) ? value : null;
    } catch {
        return null;
    }
}

export function writeStoredLocale(locale: Locale): void {
    try {
        localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
        // storage недоступен — язык просто не запомнится на устройстве.
    }
}
