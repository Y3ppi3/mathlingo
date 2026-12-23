import { describe, expect, it } from 'vitest';
import { limitView, untilParts } from './limitState';

describe('состояние шкалы лимита', () => {
    it.each([
        [0, 100, 0, 'none'], [10, 100, 0, 'ok'], [0, 100, 2, 'ok'], [69, 100, 0, 'ok'], [70, 100, 0, 'warning'],
        [89.9, 100, 0, 'warning'], [90, 100, 0, 'critical'], [99, 100, 0, 'critical'], [100, 100, 0, 'exhausted'],
        [150, 100, 0, 'exhausted'], [5, null, 0, 'unlimited'], [0, 0, 0, 'zero'], [null, 100, 0, 'unknown'],
    ] as const)('used=%s limit=%s reserved=%s → %s', (u, l, r, s) => {
        expect(limitView(u, l, r).state).toBe(s);
    });
    it('остаток не уходит в минус, проценты считаются от лимита; строки (деньги) поддерживаются', () => {
        expect(limitView(150, 100).remaining).toBe(0);
        const v = limitView('1.250000', '5');
        expect(v.pct).toBeCloseTo(25);
        expect(v.remaining).toBeCloseTo(3.75);
        expect(limitView(3, 0).pct).toBeNull();  // без деления на ноль
    });
    it('время до сброса', () => {
        const now = Date.parse('2026-12-20T20:47:00Z');
        expect(untilParts('2026-12-21T00:00:00Z', now)).toEqual({ d: 0, h: 3, m: 13 });
        expect(untilParts('2026-12-20T00:00:00Z', now)).toEqual({ d: 0, h: 0, m: 0 });
        expect(untilParts('2027-01-01T00:00:00Z', now)).toEqual({ d: 11, h: 3, m: 13 });
    });
});
