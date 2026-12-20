// src/appearance/SchemeSwitch.tsx — быстрый выбор схемы: три видимых варианта
// (светлая / тёмная / как в системе), выбранный выделен и отмечен aria-pressed.
// Раньше одиночная кнопка показывала значок ЦЕЛЕВОЙ темы, и было непонятно,
// что сейчас включено; цвета кнопки были перевёрнуты относительно темы.
import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAppearance } from './context';
import type { Scheme } from './registry';

const OPTIONS: { id: Scheme; Icon: typeof Sun }[] = [
    { id: 'light', Icon: Sun }, { id: 'dark', Icon: Moon }, { id: 'system', Icon: Monitor },
];

export default function SchemeSwitch({ labels = false, className = '' }: { labels?: boolean; className?: string }) {
    const { t } = useTranslation('common');
    const { appearance, setAppearance } = useAppearance();
    return (
        <div role="group" aria-label={t('appearance.scheme')} data-testid="scheme-switch"
             className={`inline-flex items-center gap-0.5 rounded-xl border border-gray-200 bg-gray-100 p-0.5 dark:border-gray-600 dark:bg-gray-900 ${className}`}>
            {OPTIONS.map(({ id, Icon }) => {
                const active = appearance.scheme === id;
                const label = t(`appearance.schemes.${id}`);
                return (
                    <button key={id} type="button" aria-pressed={active} title={label} aria-label={labels ? undefined : label}
                            data-scheme={id} onClick={() => setAppearance({ scheme: id })}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition-colors
                                focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-gray-900
                                ${active
                                    ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-white'
                                    : 'text-gray-500 hover:bg-white/70 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white'}`}>
                        <Icon className="h-4 w-4" aria-hidden="true" />
                        {labels && <span>{label}</span>}
                    </button>
                );
            })}
        </div>
    );
}
