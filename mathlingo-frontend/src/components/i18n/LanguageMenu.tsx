// src/components/i18n/LanguageMenu.tsx
//
// Выбор языка внутри меню под аватаром: кнопка-раскрывашка с текущим языком
// и вложенный список. Текущий язык отмечен галочкой и aria-current; список —
// обычные кнопки, поэтому работают Tab/Enter/Space; Escape сворачивает список.
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Languages } from 'lucide-react';
import { LOCALE_NATIVE_NAMES, SUPPORTED_LOCALES } from '../../i18n/locales';
import { useLocale } from '../../i18n/localeContext';

export default function LanguageMenu() {
    const { t } = useTranslation();
    const { locale, setLocale } = useLocale();
    const [open, setOpen] = useState(false);
    const listId = useId();
    const toggleRef = useRef<HTMLButtonElement>(null);

    return (
        <div onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); toggleRef.current?.focus(); } }}>
            <button
                ref={toggleRef}
                type="button"
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => setOpen((v) => !v)}
                data-testid="usermenu-language"
                className="flex w-full items-center justify-between gap-2 rounded-xl px-1 py-1 text-sm font-semibold text-gray-600 dark:text-gray-300 hover:text-indigo-600 dark:hover:text-indigo-300"
            >
                <span className="inline-flex items-center gap-2">
                    <Languages className="h-4 w-4" aria-hidden="true" />
                    {t('language')}
                </span>
                <span className="inline-flex items-center gap-1 text-gray-800 dark:text-gray-100" lang={locale}>
                    {LOCALE_NATIVE_NAMES[locale]}
                    <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                </span>
            </button>
            {open && (
                <ul id={listId} aria-label={t('userMenu.chooseLanguage', { ns: 'navigation' })} className="mt-1.5 space-y-0.5">
                    {SUPPORTED_LOCALES.map((l) => {
                        const current = l === locale;
                        return (
                            <li key={l}>
                                <button
                                    type="button"
                                    lang={l}
                                    aria-current={current ? 'true' : undefined}
                                    data-testid={`usermenu-language-${l}`}
                                    onClick={() => { setLocale(l); setOpen(false); toggleRef.current?.focus(); }}
                                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-semibold transition-colors ${
                                        current
                                            ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                                            : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                                    }`}
                                >
                                    {LOCALE_NATIVE_NAMES[l]}
                                    {current && <Check className="h-4 w-4" aria-hidden="true" />}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
