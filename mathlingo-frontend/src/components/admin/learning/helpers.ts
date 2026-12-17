// src/components/admin/learning/helpers.ts — общие классы и функции новых разделов админки
// (отдельно от компонентов: так их можно импортировать без потери Fast Refresh).
import { useTranslation } from 'react-i18next';
import type { MapSummary } from '../../../api/learningAdminApi';

export const inputCls = 'w-full px-3 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent';
export const selectCls = inputCls;

export const mapStatusTone = (m: Pick<MapSummary, 'status'>) =>
    m.status === 'published' ? 'good' as const : m.status === 'draft' ? 'info' as const : 'neutral' as const;

/** Дата в локали интерфейса; пустое значение — тире. */
export const useFormatDate = () => {
    const { i18n } = useTranslation();
    return (value: string | null | undefined, withTime = false) => {
        if (!value) return '—';
        const d = new Date(value.endsWith('Z') || value.includes('+') ? value : `${value}Z`);
        if (Number.isNaN(d.getTime())) return '—';
        return d.toLocaleString(i18n.language, withTime
            ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
            : { day: 'numeric', month: 'short', year: 'numeric' });
    };
};
