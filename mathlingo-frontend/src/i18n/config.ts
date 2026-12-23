// src/i18n/config.ts
//
// i18next + react-i18next. Русский (язык по умолчанию и запасной) входит в
// основной бандл; остальные языки грузятся отдельными чанками по требованию
// (import.meta.glob → динамический import), поэтому переключение не требует
// перезагрузки страницы, а гость на русском не скачивает лишнего.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { DEFAULT_LOCALE, type Locale } from './locales';

const reportedMissing = new Set<string>();

/** Сообщает о пропущенном ключе перевода (только в dev), каждый ключ — один раз. */
export function reportMissingKey(lngs: readonly string[], ns: string, key: string): void {
    const id = `${lngs.join(',')}:${ns}:${key}`;
    if (reportedMissing.has(id)) return;
    reportedMissing.add(id);
    console.warn(`[i18n] нет перевода: ${ns}:${key} (${lngs.join(', ')})`);
}

export const NAMESPACES = [
    'common', 'navigation', 'auth', 'landing', 'dashboard', 'profile',
    'exam', 'cookies', 'mascot', 'assistant', 'errors', 'learning', 'adminLearning', 'adminAi', 'adminPlatform', 'studentPlatform',
] as const;
export type Namespace = (typeof NAMESPACES)[number];

type Bundle = Record<string, unknown>;

// Русский — синхронно, в основном бандле.
const ruModules = import.meta.glob<Bundle>('./locales/ru/*.json', { eager: true, import: 'default' });
// Остальные — лениво, по чанку на язык и пространство имён.
// Русский уже в основном чанке — в ленивые не включаем.
const lazyModules = import.meta.glob<Bundle>(['./locales/*/*.json', '!./locales/ru/*.json'], { import: 'default' });

function nsFromPath(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1, -'.json'.length);
}

const ruResources: Record<string, Bundle> = {};
for (const [path, bundle] of Object.entries(ruModules)) ruResources[nsFromPath(path)] = bundle;

const loaded = new Set<Locale>([DEFAULT_LOCALE]);
const inFlight = new Map<Locale, Promise<void>>();

/** Загружает все пространства имён языка (один раз). */
export function loadLocaleResources(locale: Locale): Promise<void> {
    if (loaded.has(locale)) return Promise.resolve();
    const pending = inFlight.get(locale);
    if (pending) return pending;
    const prefix = `./locales/${locale}/`;
    const entries = Object.entries(lazyModules).filter(([path]) => path.startsWith(prefix));
    const promise = Promise.all(entries.map(async ([path, load]) => {
        const bundle = await load();
        i18n.addResourceBundle(locale, nsFromPath(path), bundle, true, true);
    })).then(() => {
        loaded.add(locale);
        inFlight.delete(locale);
    }, (error) => {
        inFlight.delete(locale);
        throw error;
    });
    inFlight.set(locale, promise);
    return promise;
}

let initPromise: Promise<unknown> | null = null;

/** <html lang>; вне браузера (скрипты экспорта, SSR) — ничего. */
function setHtmlLang(lang: string): void {
    if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export function initI18n(initialLocale: Locale = DEFAULT_LOCALE): Promise<unknown> {
    if (!initPromise) {
        initPromise = i18n
            .use(initReactI18next)
            .init({
                resources: { [DEFAULT_LOCALE]: ruResources },
                lng: DEFAULT_LOCALE,
                fallbackLng: DEFAULT_LOCALE,
                supportedLngs: ['ru', 'en', 'de', 'zh-Hans'],
                // zh-Hans не должен «упрощаться» до zh.
                load: 'currentOnly',
                nonExplicitSupportedLngs: false,
                ns: [...NAMESPACES],
                defaultNS: 'common',
                interpolation: { escapeValue: false }, // React сам экранирует
                returnNull: false,
                react: { useSuspense: false },
                // Обнаружение пропущенных ключей в разработке: о ключе, которого
                // нет ни в текущем языке, ни в русском, пишем в консоль один раз.
                // В сборке выключено. Полноту переводов проверяет resources.test.ts.
                saveMissing: import.meta.env.DEV,
                missingKeyHandler: reportMissingKey,
            })
            .then(() => {
                i18n.on('languageChanged', (lng) => {
                    setHtmlLang(lng);
                });
                setHtmlLang(DEFAULT_LOCALE);
            });
    }
    return initPromise.then(() => changeLocale(initialLocale));
}

let latestRequested: Locale | null = null;

/**
 * Переключает язык интерфейса, предварительно догрузив его ресурсы. При
 * быстром переключении (de → en) побеждает последний выбор, даже если чанк
 * первого языка догрузится позже.
 */
export async function changeLocale(locale: Locale): Promise<void> {
    latestRequested = locale;
    await loadLocaleResources(locale);
    if (latestRequested !== locale) return;
    if (i18n.language !== locale) await i18n.changeLanguage(locale);
    setHtmlLang(locale);
}

export default i18n;
