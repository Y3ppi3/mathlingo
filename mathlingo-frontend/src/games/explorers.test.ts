import { describe, expect, it } from 'vitest';
import { APPROACH_STEPS, approachX, LIMIT_CASES, partialSum, SERIES_CASES } from './explorers';

describe('подход к точке', () => {
    it.each(LIMIT_CASES)('$id: значения с каждой стороны подходят к заявленному пределу', (c) => {
        for (const side of ['left', 'right'] as const) {
            const gaps = Array.from({ length: APPROACH_STEPS }, (_, k) => Math.abs(c.f(approachX(side, k)) - c.limits[side]));
            gaps.slice(1).forEach((gap, i) => expect(gap).toBeLessThan(gaps[i]));
            expect(gaps.at(-1)).toBeLessThan(0.02);
        }
    });

    it('точки не попадают в саму точку подхода', () => {
        expect(approachX('left', 0)).toBe(0);
        expect(approachX('right', APPROACH_STEPS - 1)).toBeGreaterThan(1);
    });
});

describe('частичные суммы', () => {
    const [a, b] = SERIES_CASES;

    it('второй ряд сокращается: T_N = 1/2 − 1/(N + 2)', () => {
        for (const n of [1, 5, 100, 1000]) expect(partialSum(b, n)).toBeCloseTo(0.5 - 1 / (n + 2), 12);
    });

    it('первый растёт группами больше половины, хотя члены убывают', () => {
        // Группы 1/3 + 1/4, 1/5 + … + 1/8, …: в члене n знаменатель n + 1.
        for (let k = 1; k <= 8; k++) expect(partialSum(a, 2 ** (k + 1) - 1) - partialSum(a, 2 ** k - 1)).toBeGreaterThan(0.5);
        expect(a.term(1000)).toBeLessThan(a.term(1));
    });
});
