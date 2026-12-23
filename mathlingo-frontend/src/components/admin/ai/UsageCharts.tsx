// src/components/admin/ai/UsageCharts.tsx — динамика по дням (UTC): запросы и
// известная стоимость. Два отдельных графика с одной осью у каждого (не
// двухосевой); одна серия — без легенды. Таблица под графиками — табличное
// представление тех же чисел. Загружается лениво: recharts нужен только здесь.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useTranslation } from 'react-i18next';
import type { UsageRow } from '../../../api/aiAdminApi';
import { byDay, type Point } from './usageSeries';
import { Table, Td } from '../learning/ui';

const AXIS = { fontSize: 11, fill: 'currentColor' };

function DayBars({ title, data, dataKey, unit }: { title: string; data: Point[]; dataKey: 'attempts' | 'cost'; unit?: string }) {
    return (
        <figure className="min-w-0 flex-1 text-gray-500 dark:text-gray-400">
            <figcaption className="mb-1 text-sm font-medium text-gray-800 dark:text-gray-100">{title}</figcaption>
            <div className="h-48 text-[#257de0] dark:text-[#338ced]">
                <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }} barCategoryGap={2}>
                        <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.12} />
                        <XAxis dataKey="day" tick={{ ...AXIS, fill: '#6b7280' }} tickLine={false} axisLine={false} minTickGap={16} />
                        <YAxis tick={{ ...AXIS, fill: '#6b7280' }} tickLine={false} axisLine={false} width={dataKey === 'cost' ? 64 : 44}
                               allowDecimals={dataKey === 'cost'} tickFormatter={(v: number) => (dataKey === 'cost' ? Number(v.toPrecision(3)).toString() : String(v))} />
                        <Tooltip cursor={{ fillOpacity: 0.08 }} isAnimationActive={false}
                                 formatter={(v) => [`${v}${unit ? ` ${unit}` : ''}`, title]} />
                        <Bar dataKey={dataKey} fill="currentColor" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                </ResponsiveContainer>
            </div>
        </figure>
    );
}

export default function UsageCharts({ rows }: { rows: UsageRow[] }) {
    const { t } = useTranslation('adminAi');
    const { points, currency, mixedCurrency } = byDay(rows);
    if (points.length === 0) return null;
    const totalOk = points.reduce((s, p) => s + p.ok, 0);
    const fb = points.reduce((s, p) => s + p.fallback, 0);
    return (
        <div className="space-y-3" data-testid="usage-charts">
            <div className="flex flex-col gap-4 lg:flex-row">
                <DayBars title={t('usage.chartRequests')} data={points} dataKey="attempts" />
                <DayBars title={t('usage.chartCost')} data={points} dataKey="cost" unit={currency ?? undefined} />
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('usage.fallbackShare', { pct: totalOk ? Math.round((fb / totalOk) * 100) : 0, n: fb })}
                {mixedCurrency && <> · {t('usage.mixedCurrency', { currency })}</>}
            </p>
            <details className="text-sm">
                <summary className="cursor-pointer text-gray-600 dark:text-gray-300">{t('usage.tableView')}</summary>
                <Table label={t('usage.tableView')} head={[t('usage.group.day'), t('usage.attempts'), 'ok', t('usage.errors'), t('usage.fallback'), t('usage.cost')]}>
                    {points.map((p) => (
                        <tr key={p.day}>
                            <Td>{p.day}</Td><Td>{p.attempts}</Td><Td>{p.ok}</Td><Td>{p.errors}</Td><Td>{p.fallback}</Td>
                            <Td>{p.cost !== null ? `${p.cost.toFixed(4)} ${currency ?? ''}` : '—'}</Td>
                        </tr>
                    ))}
                </Table>
            </details>
        </div>
    );
}
