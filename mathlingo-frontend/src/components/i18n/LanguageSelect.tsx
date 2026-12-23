// src/components/i18n/LanguageSelect.tsx
//
// Выбор языка в футере и на экранах входа. Нативный <select>: полноценная
// клавиатура, экранные дикторы и системный выбор на мобильных из коробки.
// Названия языков — на самих языках, без флагов.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Languages } from 'lucide-react';
import { LOCALE_NATIVE_NAMES, SUPPORTED_LOCALES, isLocale } from '../../i18n/locales';
import { useLocale } from '../../i18n/localeContext';

export default function LanguageSelect({ className = '', testId = 'language-select' }: { className?: string; testId?: string }) {
    const { t } = useTranslation();
    const { locale, setLocale } = useLocale();
    const id = useId();
    return (
        <div className={`inline-flex items-center gap-2 ${className}`}>
            <Languages className="h-4 w-4 text-gray-400 dark:text-gray-500" aria-hidden="true" />
            <label htmlFor={id} className="sr-only">{t('footer.language')}</label>
            <select
                id={id}
                value={locale}
                data-testid={testId}
                onChange={(e) => { if (isLocale(e.target.value)) setLocale(e.target.value); }}
                className="rounded-xl border-2 border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 px-2.5 py-1.5 text-sm font-semibold text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-brand"
            >
                {SUPPORTED_LOCALES.map((l) => (
                    <option key={l} value={l} lang={l}>{LOCALE_NATIVE_NAMES[l]}</option>
                ))}
            </select>
        </div>
    );
}
