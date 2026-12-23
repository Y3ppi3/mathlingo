// Ряды по дням для графиков «Расходы и лимиты» (тестовый адаптер исключён).
import type { UsageQuery, UsageRow } from '../../../api/aiAdminApi';

export interface Point { day: string; attempts: number; ok: number; errors: number; fallback: number; cost: number | null }

export function byDay(rows: UsageRow[]): { points: Point[]; currency: string | null; mixedCurrency: boolean } {
    const real = rows.filter((r) => !r.is_test && r.key);
    const currencies = [...new Set(real.filter((r) => r.cost !== null).map((r) => r.currency ?? ''))];
    const currency = currencies[0] ?? null;
    const map = new Map<string, Point>();
    for (const r of real) {
        const p = map.get(r.key!) ?? { day: r.key!, attempts: 0, ok: 0, errors: 0, fallback: 0, cost: null };
        p.attempts += r.attempts; p.ok += r.ok; p.errors += r.errors; p.fallback += r.fallback_ok ?? 0;
        if (r.cost !== null && (r.currency ?? '') === (currency ?? '')) p.cost = (p.cost ?? 0) + Number(r.cost);
        map.set(r.key!, p);
    }
    return { points: [...map.values()].sort((a, b) => a.day.localeCompare(b.day)), currency, mixedCurrency: currencies.length > 1 };
}


export const PERIODS = ['today', '7d', '30d', 'month', 'custom'] as const;
export type Period = (typeof PERIODS)[number];
const isoDay = (d: Date) => d.toISOString().slice(0, 10);  // календарные сутки UTC — как у счётчиков

export function periodQuery(p: Period, from: string, to: string, now = new Date()): UsageQuery {
    const today = isoDay(now);
    const back = (n: number) => isoDay(new Date(now.getTime() - n * 86400000));
    if (p === 'today') return { date_from: today, date_to: today };
    if (p === '7d') return { date_from: back(6), date_to: today };
    if (p === '30d') return { date_from: back(29), date_to: today };
    if (p === 'month') return { date_from: `${today.slice(0, 7)}-01`, date_to: today };
    return { date_from: from || today, date_to: to || today };
}
