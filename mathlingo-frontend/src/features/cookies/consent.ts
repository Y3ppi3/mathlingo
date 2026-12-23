// src/features/cookies/consent.ts
//
// Хранение решения о cookie (COOKIE_CONSENT.md). Чистый модуль без React.
//
// Категории — только реально существующие в MathLingo:
//   necessary      — всегда включены: httpOnly-кука сессии `token`
//                    (и `admin_token` в админке), служебные настройки,
//                    выбранные пользователем (тема, язык, это решение);
//   externalFonts  — шрифт Nunito с Google Fonts (сторонний запрос: Google
//                    получает IP-адрес). Без согласия — системный шрифт.
// Аналитики и рекламы в приложении нет, поэтому таких категорий тоже нет.
//
// В записи нет персональных данных: версия, дата (без времени) и флаги.

export const CONSENT_STORAGE_KEY = 'mathlingo.cookieConsent';
// Повышается при изменении состава категорий или текста политики — тогда
// баннер показывается снова. Та же константа в public/consent-init.js.
export const CONSENT_VERSION = 1;

export const OPTIONAL_CATEGORIES = ['externalFonts'] as const;
export type OptionalCategory = (typeof OPTIONAL_CATEGORIES)[number];
export type ConsentCategories = Record<OptionalCategory, boolean>;

export interface ConsentRecord {
    version: number;
    decidedAt: string; // YYYY-MM-DD
    categories: ConsentCategories;
}

export const NONE_OPTIONAL: ConsentCategories = { externalFonts: false };
export const ALL_OPTIONAL: ConsentCategories = { externalFonts: true };

function isCategories(value: unknown): value is ConsentCategories {
    if (!value || typeof value !== 'object') return false;
    return OPTIONAL_CATEGORIES.every((c) => typeof (value as Record<string, unknown>)[c] === 'boolean');
}

/** Действующее решение или null (нет решения, повреждено, старая версия). */
export function readConsent(): ConsentRecord | null {
    try {
        const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<ConsentRecord>;
        if (parsed.version !== CONSENT_VERSION || !isCategories(parsed.categories)) return null;
        return {
            version: parsed.version,
            decidedAt: typeof parsed.decidedAt === 'string' ? parsed.decidedAt : '',
            categories: { ...NONE_OPTIONAL, ...parsed.categories },
        };
    } catch {
        return null;
    }
}

export function writeConsent(categories: ConsentCategories, now: Date = new Date()): ConsentRecord {
    const record: ConsentRecord = {
        version: CONSENT_VERSION,
        decidedAt: now.toISOString().slice(0, 10),
        // Только известные категории — лишние ключи не сохраняются.
        categories: Object.fromEntries(OPTIONAL_CATEGORIES.map((c) => [c, categories[c] === true])) as ConsentCategories,
    };
    try {
        localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(record));
    } catch {
        // storage недоступен — решение действует до закрытия вкладки.
    }
    return record;
}
