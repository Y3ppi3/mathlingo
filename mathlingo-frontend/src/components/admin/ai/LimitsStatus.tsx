// src/components/admin/ai/LimitsStatus.tsx — «Лимиты сейчас»: список шкал по
// каждому лимиту, который шлюз действительно применяет (docs/AI_LIMITS.md).
// Состояние всегда передаётся текстом и значком, не только цветом; полоса не
// анимируется. Это лимиты MathLingo, а не квоты подписок ChatGPT/Claude.
import { AlertOctagon, AlertTriangle, Ban, CheckCircle2, CircleDashed, HelpCircle, Infinity as InfinityIcon, OctagonX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LimitBar, LimitsStatusData } from '../../../api/aiAdminApi';
import { Section } from '../learning/ui';
import { limitView, untilParts, type LimitState } from './limitState';

const TONE: Record<LimitState, { bar: string; text: string; Icon: typeof CheckCircle2 }> = {
    none: { bar: 'bg-brand', text: 'text-gray-600 dark:text-gray-300', Icon: CircleDashed },
    ok: { bar: 'bg-brand', text: 'text-gray-600 dark:text-gray-300', Icon: CheckCircle2 },
    warning: { bar: 'bg-amber-500 dark:bg-amber-400', text: 'text-amber-800 dark:text-amber-300', Icon: AlertTriangle },
    critical: { bar: 'bg-orange-600 dark:bg-orange-500', text: 'text-orange-800 dark:text-orange-300', Icon: AlertOctagon },
    exhausted: { bar: 'bg-red-600 dark:bg-red-500', text: 'text-red-700 dark:text-red-300', Icon: OctagonX },
    unlimited: { bar: 'bg-gray-300 dark:bg-gray-600', text: 'text-gray-600 dark:text-gray-300', Icon: InfinityIcon },
    zero: { bar: 'bg-gray-400 dark:bg-gray-500', text: 'text-gray-700 dark:text-gray-200', Icon: Ban },
    unknown: { bar: 'bg-gray-300 dark:bg-gray-600', text: 'text-gray-600 dark:text-gray-300', Icon: HelpCircle },
};

function useFormatters() {
    const { t, i18n } = useTranslation('adminAi');
    const lang = i18n.language;
    const nf = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 });
    const when = (iso: string) => {
        const d = new Date(iso);
        const utc = new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' }).format(d);
        const local = new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(d);
        const { d: days, h, m } = untilParts(iso);
        return days > 0 ? t('meter.resetDays', { utc, local, d: days, h }) : t('meter.reset', { utc, local, h, m });
    };
    return { t, nf, when };
}

export function Meter({ label, used, limit, reserved = 0, unit, resetAt, testId }: {
    label: string; used: number | string | null; limit: number | string | null; reserved?: number | string;
    unit?: string; resetAt?: string; testId?: string;
}) {
    const { t, nf, when } = useFormatters();
    const v = limitView(used, limit, reserved);
    const tone = TONE[v.state];
    const fmt = (n: number | null) => (n === null ? '—' : `${nf.format(n)}${unit ? ` ${unit}` : ''}`);
    const width = v.pct === null ? (v.state === 'zero' ? 100 : 0) : Math.min(100, v.pct);
    return (
        <li className="space-y-1.5 py-3" data-testid={testId} data-state={v.state}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="font-medium text-gray-900 dark:text-gray-100">{label}</span>
                <span className="text-sm tabular-nums text-gray-700 dark:text-gray-200">
                    {v.state === 'unlimited' ? t('meter.usedNoLimit', { used: fmt(v.used) })
                        : v.state === 'unknown' ? t('meter.noData')
                            : t('meter.usedOf', { used: fmt(v.used), limit: fmt(v.limit) })}
                    {v.pct !== null && <span className="ml-1 text-gray-500 dark:text-gray-400">({nf.format(Math.round(v.pct))} %)</span>}
                </span>
            </div>
            {v.state !== 'unlimited' && v.state !== 'unknown' && (
                <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" role="meter"
                     aria-label={label} aria-valuemin={0} aria-valuemax={v.limit ?? 0} aria-valuenow={v.used ?? 0}
                     aria-valuetext={t(`meter.state.${v.state}`)}>
                    <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${width}%` }} />
                </div>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                <span className={`inline-flex items-center gap-1 font-semibold ${tone.text}`}>
                    <tone.Icon className="h-3.5 w-3.5" aria-hidden="true" />{t(`meter.state.${v.state}`)}
                </span>
                {v.remaining !== null && v.state !== 'zero' && <span className="text-gray-600 dark:text-gray-300">{t('meter.remaining', { n: fmt(v.remaining) })}</span>}
                {v.reserved > 0 && <span className="text-gray-600 dark:text-gray-300">{t('meter.reserved', { n: nf.format(v.reserved) })}</span>}
                {resetAt && <span className="text-gray-500 dark:text-gray-400">{when(resetAt)}</span>}
            </div>
        </li>
    );
}

export default function LimitsStatus({ data }: { data: LimitsStatusData }) {
    const { t, nf, when } = useFormatters();
    const label = (b: LimitBar) => b.key === 'per_purpose_daily_requests'
        ? t('meter.perPurpose', { purpose: t(`purposes.${b.purpose}`, { defaultValue: b.purpose ?? '' }) })
        : t(`limits.${b.key}`, { defaultValue: b.key });
    const s = data.students;
    const tok = (u: LimitsStatusData['tokens']['day']) => u.input === null && u.output === null
        ? t('meter.noData') : `${u.input !== null ? nf.format(u.input) : '—'} / ${u.output !== null ? nf.format(u.output) : '—'}`;
    return (
        <Section title={t('meter.title')}>
            <p className="text-sm text-gray-600 dark:text-gray-300">{t('meter.subtitle')}</p>
            <ul className="divide-y divide-gray-200 dark:divide-gray-700" data-testid="limits-status">
                {data.bars.map((b) => (
                    <Meter key={`${b.key}-${b.purpose ?? ''}`} testId={`meter-${b.key}${b.purpose ? `-${b.purpose}` : ''}`}
                           label={b.key === 'per_admin_daily_requests' ? t('meter.mine') : label(b)}
                           used={b.used} limit={b.limit} reserved={b.reserved}
                           unit={b.unit === 'cost' ? (b.currency ?? undefined) : undefined} resetAt={b.reset_at} />
                ))}
                <li className="space-y-1 py-3 text-sm" data-testid="meter-students">
                    <div className="font-medium text-gray-900 dark:text-gray-100">{t('limits.per_user_daily_requests')}</div>
                    <div className="text-gray-700 dark:text-gray-200">
                        {s.limit === null ? t('meter.state.unlimited') : s.limit === 0 ? t('meter.state.zero')
                            : t('meter.students', { limit: s.limit, active: s.active, at: s.at_limit, near: s.near_limit, max: s.max_used })}
                    </div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">{when(s.reset_at)}</div>
                </li>
                <li className="space-y-1 py-3 text-sm">
                    <div className="font-medium text-gray-900 dark:text-gray-100">{t('meter.tokens')}</div>
                    <div className="text-gray-700 dark:text-gray-200">{t('meter.tokensLine', { day: tok(data.tokens.day), month: tok(data.tokens.month) })}</div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">
                        {t('meter.noTokenLimit')}
                        {data.tokens.day.ok_missing_pricing > 0 && <> · {t('meter.missingPricing', { n: data.tokens.day.ok_missing_pricing })}</>}
                        {data.tokens.day.ok_without_usage > 0 && <> · {t('usage.noUsage', { n: data.tokens.day.ok_without_usage })}</>}
                    </div>
                </li>
                <li className="space-y-1 py-3 text-sm">
                    <div className="font-medium text-gray-900 dark:text-gray-100">{t('limits.max_concurrency')}</div>
                    <div className="text-gray-700 dark:text-gray-200">
                        {t('meter.concurrency', { limit: data.concurrency.per_process_limit, now: data.concurrency.in_flight_all_processes })}
                    </div>
                </li>
            </ul>
            <ul className="list-disc space-y-1 pl-5 text-xs text-gray-500 dark:text-gray-400">
                <li>{t('meter.unsupported')}</li>
                <li>{t('meter.external')}</li>
                <li>{t('meter.timezone')}</li>
            </ul>
        </Section>
    );
}
