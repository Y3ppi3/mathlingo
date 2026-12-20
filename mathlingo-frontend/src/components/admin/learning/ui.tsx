// src/components/admin/learning/ui.tsx
//
// Общие элементы новых разделов админки (docs/ADMIN_PANEL.md, «Единые
// элементы»): заголовок страницы с действиями, таблица с горизонтальной
// прокруткой на узком экране, метки статусов, пустые и ошибочные состояния,
// модальное окно, поля формы. Сдержанный стиль, обе темы.
import { ReactNode, useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';


type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
const BTN: Record<Variant, string> = {
    primary: 'bg-brand hover:bg-brand-dark text-white border-transparent',
    secondary: 'bg-white dark:bg-gray-700 hover:bg-gray-50 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-100 border-gray-300 dark:border-gray-600',
    danger: 'bg-white dark:bg-gray-800 hover:bg-cardinal/10 text-cardinal border-cardinal/40',
    ghost: 'bg-transparent hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 border-transparent',
};

export const Btn = ({ variant = 'secondary', small, className = '', ...rest }:
    React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean }) => (
    <button
        type="button"
        {...rest}
        style={{ padding: small ? '0.25rem 0.625rem' : '0.45rem 0.875rem', ...rest.style }}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${small ? 'text-xs' : ''} ${BTN[variant]} ${className}`}
    />
);

export const PageHeader = ({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) => (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
);

/** Таблица: на узком экране прокручивается внутри рамки, а не режется. */
export const Table = ({ head, children, label }: { head: ReactNode[]; children: ReactNode; label?: string }) => (
    <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-sm" aria-label={label}>
            <thead className="bg-gray-50 dark:bg-gray-700/50">
                <tr>
                    {head.map((h, i) => (
                        <th key={i} scope="col" className="whitespace-nowrap px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{h}</th>
                    ))}
                </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700 bg-white dark:bg-gray-800">{children}</tbody>
        </table>
    </div>
);

export const Td = ({ children, className = '', ...rest }: React.TdHTMLAttributes<HTMLTableCellElement>) => (
    <td {...rest} className={`px-4 py-2.5 align-top text-gray-700 dark:text-gray-200 ${className}`}>{children}</td>
);

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';
const TONE: Record<Tone, string> = {
    neutral: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
    good: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
    warn: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
    bad: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
    info: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
};
export const Badge = ({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) => (
    <span title={title} className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[tone]}`}>{children}</span>
);

export const Notice = ({ tone = 'info', title, children, action }: { tone?: Tone; title?: ReactNode; children?: ReactNode; action?: ReactNode }) => (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={`flex flex-col gap-2 rounded-xl border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between ${{
        neutral: 'border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-800',
        good: 'border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10',
        warn: 'border-amber-200 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10',
        bad: 'border-rose-200 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10',
        info: 'border-sky-200 bg-sky-50 dark:border-sky-500/30 dark:bg-sky-500/10',
    }[tone]}`}>
        <div className="min-w-0 text-gray-800 dark:text-gray-100">
            {title && <p className="font-semibold">{title}</p>}
            {children && <div className="text-gray-700 dark:text-gray-300">{children}</div>}
        </div>
        {action && <div className="flex-shrink-0">{action}</div>}
    </div>
);

export const Empty = ({ title, hint, action }: { title: string; hint?: ReactNode; action?: ReactNode }) => (
    <div className="rounded-xl border border-dashed border-gray-300 dark:border-gray-600 px-4 py-10 text-center">
        <p className="font-semibold text-gray-700 dark:text-gray-200">{title}</p>
        {hint && <p className="mx-auto mt-1 max-w-md text-sm text-gray-500 dark:text-gray-400">{hint}</p>}
        {action && <div className="mt-4">{action}</div>}
    </div>
);

export const Loading = () => {
    const { t } = useTranslation('adminLearning');
    return (
        <div className="flex items-center gap-3 py-10 text-sm text-gray-500 dark:text-gray-400" role="status">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent" />
            {t('common.loading')}
        </div>
    );
};

export const LoadError = ({ message, onRetry }: { message: string; onRetry?: () => void }) => {
    const { t } = useTranslation('adminLearning');
    return <Notice tone="bad" title={message} action={onRetry && <Btn small onClick={onRetry}>{t('common.retry')}</Btn>} />;
};

export const Field = ({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string) => ReactNode }) => {
    const id = useId();
    return (
        <div className="space-y-1">
            <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
            {children(id)}
            {hint && !error && <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
            {error && <p className="text-xs font-medium text-cardinal">{error}</p>}
        </div>
    );
};

export const Modal = ({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) => {
    const { t } = useTranslation('adminLearning');
    const ref = useRef<HTMLDivElement>(null);
    // onClose обычно стрелочная функция и меняется на каждом рендере: держим её
    // в ref, а фокус ставим один раз при открытии. Иначе каждый ввод в поле
    // окна перерисовывал его, фокус прыгал на первую кнопку и текст терялся.
    const closeRef = useRef(onClose);
    useEffect(() => { closeRef.current = onClose; });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
        window.addEventListener('keydown', onKey);
        const first = ref.current?.querySelector<HTMLElement>('input:not([type="radio"]):not([type="checkbox"]), select, textarea')
            ?? ref.current?.querySelector<HTMLElement>('button');
        first?.focus();
        return () => window.removeEventListener('keydown', onKey);
    }, []);
    return (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:px-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div ref={ref} role="dialog" aria-modal="true" aria-label={title}
                 className={`ml-surface flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-2xl dark:bg-gray-800 sm:rounded-2xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-lg'}`}>
                <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3 dark:border-gray-700">
                    <h3 className="font-semibold text-gray-900 dark:text-white">{title}</h3>
                    <Btn variant="ghost" small onClick={onClose} aria-label={t('common.close')}>✕</Btn>
                </div>
                <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">{children}</div>
                {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-gray-200 px-5 py-3 dark:border-gray-700">{footer}</div>}
            </div>
        </div>
    );
};

export const Stat = ({ value, label, tone }: { value: ReactNode; label: string; tone?: Tone }) => (
    <div className={`rounded-xl border px-4 py-3 ${tone === 'warn' ? 'border-amber-200 dark:border-amber-500/30' : tone === 'bad' ? 'border-rose-200 dark:border-rose-500/30' : 'border-gray-200 dark:border-gray-700'}`}>
        <div className="text-2xl font-bold text-gray-900 dark:text-white">{value}</div>
        <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{label}</div>
    </div>
);

export const Section = ({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) => (
    <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200">{title}</h3>
            {actions}
        </div>
        {children}
    </section>
);
