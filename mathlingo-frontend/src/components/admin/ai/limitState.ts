// src/components/admin/ai/limitState.ts — состояние шкалы лимита (docs/AI_LIMITS.md).
// <70 % — обычное, 70–<90 — предупреждение, 90–<100 — критично, ≥100 — исчерпан.
// null-лимит — «без лимита», 0 — «запрещено»; без данных — «неизвестно».
export type LimitState = 'unknown' | 'unlimited' | 'zero' | 'none' | 'ok' | 'warning' | 'critical' | 'exhausted';

export interface LimitView {
    state: LimitState;
    used: number | null;
    limit: number | null;
    remaining: number | null;
    pct: number | null;          // 0..100+, без ограничения сверху (для подписи)
    reserved: number;
}

const num = (v: number | string | null | undefined): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : null;
};

export function limitView(usedRaw: number | string | null | undefined, limitRaw: number | string | null | undefined,
                          reservedRaw: number | string | null | undefined = 0): LimitView {
    const used = num(usedRaw);
    const limit = num(limitRaw);
    const reserved = num(reservedRaw) ?? 0;
    if (used === null) return { state: 'unknown', used, limit, remaining: null, pct: null, reserved };
    if (limit === null) return { state: 'unlimited', used, limit, remaining: null, pct: null, reserved };
    if (limit <= 0) return { state: 'zero', used, limit: 0, remaining: 0, pct: null, reserved };
    const pct = (used / limit) * 100;
    const remaining = Math.max(0, limit - used);
    const state: LimitState = pct >= 100 ? 'exhausted' : pct >= 90 ? 'critical' : pct >= 70 ? 'warning'
        : used === 0 && reserved === 0 ? 'none' : 'ok';
    return { state, used, limit, remaining, pct, reserved };
}

/** «через 3 ч 12 мин» — без библиотек; отрицательное → 0. */
export function untilParts(resetIso: string, now: number = Date.now()): { d: number; h: number; m: number } {
    const ms = Math.max(0, Date.parse(resetIso) - now);
    const total = Math.floor(ms / 60000);
    return { d: Math.floor(total / 1440), h: Math.floor((total % 1440) / 60), m: total % 60 };
}
