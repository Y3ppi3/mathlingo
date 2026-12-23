// src/features/cookies/CookieConsent.tsx
//
// Провайдер решения о cookie + баннер первого визита + окно настроек.
// «Принять все» и «Только обязательные» — равноправные кнопки одного вида:
// без предвыбранных галочек и визуального давления (COOKIE_CONSENT.md).
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Cookie, X } from 'lucide-react';
import {
    ALL_OPTIONAL, NONE_OPTIONAL, OPTIONAL_CATEGORIES, readConsent, writeConsent,
    type ConsentCategories, type ConsentRecord,
} from './consent';
import { disableExternalFont, enableExternalFont } from './externalFonts';

import { CookieConsentContext, useCookieConsent } from './consentContext';

/** Применяет решение к странице сразу, без перезагрузки. */
function applyConsent(categories: ConsentCategories) {
    if (categories.externalFonts) enableExternalFont();
    else disableExternalFont();
}

export function CookieConsentProvider({ children }: { children: React.ReactNode }) {
    const [consent, setConsent] = useState<ConsentRecord | null>(() => readConsent());
    const [settingsOpen, setSettingsOpen] = useState(false);
    const returnFocusRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        // До решения необязательное выключено (ничего не подключаем).
        applyConsent(consent?.categories ?? NONE_OPTIONAL);
    }, [consent]);

    // Фокус возвращается туда, откуда открыли настройки (кнопка в футере).
    const restoreFocus = useCallback(() => {
        const el = returnFocusRef.current;
        returnFocusRef.current = null;
        el?.focus?.();
    }, []);
    const save = useCallback((categories: ConsentCategories) => {
        setConsent(writeConsent(categories));
        setSettingsOpen(false);
        restoreFocus();
    }, [restoreFocus]);
    const acceptAll = useCallback(() => save(ALL_OPTIONAL), [save]);
    const rejectOptional = useCallback(() => save(NONE_OPTIONAL), [save]);
    const openSettings = useCallback(() => {
        returnFocusRef.current = document.activeElement as HTMLElement | null;
        setSettingsOpen(true);
    }, []);
    const closeSettings = useCallback(() => {
        setSettingsOpen(false);
        restoreFocus();
    }, [restoreFocus]);

    const value = useMemo(() => ({ consent, save, acceptAll, rejectOptional, openSettings }),
        [consent, save, acceptAll, rejectOptional, openSettings]);

    return (
        <CookieConsentContext.Provider value={value}>
            {children}
            {!consent && !settingsOpen && <CookieBanner />}
            {settingsOpen && (
                <CookieSettingsModal
                    initial={consent?.categories ?? NONE_OPTIONAL}
                    onSave={save}
                    onClose={closeSettings}
                />
            )}
        </CookieConsentContext.Provider>
    );
}


const BTN = 'inline-flex items-center justify-center rounded-2xl border-2 px-4 py-2.5 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-4';
// Одинаковый вес у «принять» и «отклонить» — без «тёмных паттернов».
const BTN_CHOICE = `${BTN} border-brand bg-brand text-white hover:bg-brand-dark focus-visible:ring-brand-light`;
const BTN_SECONDARY = `${BTN} border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300`;

function CookieBanner() {
    const { t } = useTranslation('cookies');
    const { acceptAll, rejectOptional, openSettings } = useCookieConsent();
    const titleId = useId();
    return (
        <section
            role="region"
            aria-labelledby={titleId}
            data-testid="cookie-banner"
            className="fixed inset-x-3 bottom-3 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:max-w-md z-[60] rounded-3xl border-2 border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-900 p-4 sm:p-5 shadow-card motion-safe:animate-float-up"
        >
            <div className="flex items-start gap-3">
                <Cookie className="mt-0.5 h-5 w-5 flex-shrink-0 text-brand dark:text-brand-light" aria-hidden="true" />
                <div className="min-w-0">
                    <h2 id={titleId} className="text-base font-extrabold text-gray-900 dark:text-white">
                        {t('banner.title')}
                    </h2>
                    <p className="mt-1 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
                        {t('banner.text')}
                    </p>
                </div>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button type="button" onClick={acceptAll} className={BTN_CHOICE} data-testid="cookie-accept">
                    {t('banner.acceptAll')}
                </button>
                <button type="button" onClick={rejectOptional} className={BTN_CHOICE} data-testid="cookie-reject">
                    {t('banner.rejectOptional')}
                </button>
                <button type="button" onClick={openSettings} className={`${BTN_SECONDARY} sm:col-span-2`} data-testid="cookie-settings">
                    {t('banner.settings')}
                </button>
            </div>
        </section>
    );
}

function CookieSettingsModal({ initial, onSave, onClose }: {
    initial: ConsentCategories;
    onSave: (c: ConsentCategories) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation('cookies');
    const [draft, setDraft] = useState<ConsentCategories>(initial);
    const titleId = useId();
    const dialogRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        dialogRef.current?.querySelector<HTMLElement>('input, button')?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'Tab' && dialogRef.current) {
                // Простая ловушка фокуса внутри окна.
                const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button, input'));
                if (!items.length) return;
                const first = items[0];
                const last = items[items.length - 1];
                if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    return (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/40 p-3" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                data-testid="cookie-modal"
                className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl border-2 border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-900 p-5 sm:p-6 motion-safe:animate-pop-in"
            >
                <div className="flex items-start justify-between gap-4">
                    <h2 id={titleId} className="text-lg font-extrabold text-gray-900 dark:text-white">{t('modal.title')}</h2>
                    <button type="button" onClick={onClose} aria-label={t('close', { ns: 'common' })}
                        className="rounded-xl p-1.5 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800">
                        <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                </div>
                <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{t('modal.intro')}</p>

                <ul className="mt-4 space-y-3">
                    <li className="rounded-2xl border-2 border-gray-100 dark:border-gray-700 p-4">
                        <div className="flex items-center justify-between gap-3">
                            <span className="font-bold text-gray-900 dark:text-white">{t('categories.necessary.title')}</span>
                            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">{t('modal.alwaysOn')}</span>
                        </div>
                        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{t('categories.necessary.description')}</p>
                    </li>
                    {OPTIONAL_CATEGORIES.map((category) => {
                        const inputId = `cookie-cat-${category}`;
                        return (
                            <li key={category} className="rounded-2xl border-2 border-gray-100 dark:border-gray-700 p-4">
                                <div className="flex items-center justify-between gap-3">
                                    <label htmlFor={inputId} className="font-bold text-gray-900 dark:text-white">
                                        {t(`categories.${category}.title`)}
                                    </label>
                                    <input
                                        id={inputId}
                                        type="checkbox"
                                        role="switch"
                                        aria-checked={draft[category]}
                                        checked={draft[category]}
                                        onChange={(e) => setDraft((d) => ({ ...d, [category]: e.target.checked }))}
                                        data-testid={`cookie-toggle-${category}`}
                                        className="h-5 w-5 accent-brand"
                                    />
                                </div>
                                <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{t(`categories.${category}.description`)}</p>
                            </li>
                        );
                    })}
                </ul>

                <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">{t('modal.noPolicy')}</p>

                <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <button type="button" onClick={() => onSave(NONE_OPTIONAL)} className={BTN_CHOICE} data-testid="cookie-modal-reject">
                        {t('modal.rejectAll')}
                    </button>
                    <button type="button" onClick={() => onSave(ALL_OPTIONAL)} className={BTN_CHOICE} data-testid="cookie-modal-accept">
                        {t('modal.acceptAll')}
                    </button>
                    <button type="button" onClick={() => onSave(draft)} className={BTN_SECONDARY} data-testid="cookie-modal-save">
                        {t('modal.save')}
                    </button>
                </div>
            </div>
        </div>
    );
}
