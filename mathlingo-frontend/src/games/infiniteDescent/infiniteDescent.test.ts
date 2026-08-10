// src/games/infiniteDescent/infiniteDescent.test.ts
//
// Тесты «Бесконечного спуска». Главное, что здесь проверяется, — что игра
// ДЕТЕРМИНИРОВАНА: один и тот же забег всегда даёт один и тот же исход, а
// безопасная глубина совпадает с независимым перебором частичных сумм.
import { describe, expect, it } from 'vitest';
import {
    MAX_FLOORS, SAFE_MARGIN,
    buildDescent, formatAmount, partialSums, tailBound, termLabel, termOf,
    type Descent, type DescentSpec,
} from './series';
import {
    canDescend, createRun, descend, evacuate, loadOf, starsForRun,
} from './engine';
import { DESCENT_LEVELS, getDescentById } from './levels';

const spec = (over: Partial<DescentSpec> = {}): DescentSpec => ({
    level_id: 'test', title: 'Тест', tier: 1, story: '',
    series: { kind: 'geometric', scale: 1, ratio: 0.5 }, limit: 2.5, ...over,
});

/** Независимый перебор: самый глубокий этаж, где сумма ещё не перешла предел. */
const bruteForceDepth = (d: Descent): number => {
    let sum = 0;
    for (let n = 1; n <= MAX_FLOORS; n++) {
        sum += termOf(d.series, n);
        if (sum > d.limit) return n - 1;
    }
    return MAX_FLOORS;
};

/** Прогон забега до заданного этажа. */
const runTo = (d: Descent, floor: number) => {
    let run = createRun();
    for (let i = 0; i < floor; i++) run = descend(d, run);
    return run;
};

describe('члены ряда', () => {
    it('геометрический убывает в заданное число раз', () => {
        const s = { kind: 'geometric' as const, scale: 1, ratio: 0.5 };
        expect(termOf(s, 1)).toBe(1);
        expect(termOf(s, 2)).toBe(0.5);
        expect(termOf(s, 4)).toBe(0.125);
    });

    it('гармонический — это ровно 1/n', () => {
        const s = { kind: 'harmonic' as const, scale: 1 };
        expect(termOf(s, 3)).toBeCloseTo(1 / 3, 12);
    });

    it('знакочередующийся меняет знак через один', () => {
        const s = { kind: 'alternating' as const, scale: 1, alternatingPower: 1 };
        expect(termOf(s, 1)).toBe(1);
        expect(termOf(s, 2)).toBe(-0.5);
        expect(termOf(s, 3)).toBeCloseTo(1 / 3, 12);
    });

    it('этажи нумеруются с первого, нулевой — ошибка', () => {
        expect(() => termOf({ kind: 'harmonic', scale: 1 }, 0)).toThrow(/с первого/);
    });

    it('частичные суммы накапливаются', () => {
        const sums = partialSums({ kind: 'geometric', scale: 1, ratio: 0.5 }, 4);
        expect(sums).toEqual([1, 1.5, 1.75, 1.875]);
    });
});

describe('оценка хвоста', () => {
    it('у геометрического ряда хвост конечен', () => {
        const s = { kind: 'geometric' as const, scale: 1, ratio: 0.5 };
        // После 3-го этажа осталось ровно 0,25 = 1/8 + 1/16 + …
        expect(tailBound(s, 3)).toBeCloseTo(0.25, 12);
    });

    it('у гармонического — бесконечен, и это причина ловушки', () => {
        expect(tailBound({ kind: 'harmonic', scale: 1 }, 100)).toBe(Infinity);
    });

    it('у знакочередующегося ограничен первым отброшенным членом', () => {
        const s = { kind: 'alternating' as const, scale: 1, alternatingPower: 1 };
        expect(tailBound(s, 4)).toBeCloseTo(1 / 5, 12);
    });

    it('у степенного с p ≤ 1 хвост не ограничен', () => {
        expect(tailBound({ kind: 'power', scale: 1, power: 1 }, 10)).toBe(Infinity);
        expect(tailBound({ kind: 'power', scale: 1, power: 2 }, 10)).toBeLessThan(0.2);
    });
});

describe('сборка уровня', () => {
    it('честный уровень собирается и знает безопасную глубину', () => {
        const d = buildDescent(spec());
        expect(d.safeDepth).toBe(bruteForceDepth(d));
        expect(d.breaks).toBe(false);
        expect(d.terms).toHaveLength(MAX_FLOORS);
    });

    it('отклоняет уровень, где сумма ложится вплотную к пределу', () => {
        // S₂ = 1,5 ровно — вердикт зависел бы от последнего бита.
        expect(() => buildDescent(spec({ limit: 1.5 }))).toThrow(/вплотную к пределу/);
    });

    it('отклоняет уровень, где верёвка рвётся на первом этаже', () => {
        expect(() => buildDescent(spec({ limit: 0.5 }))).toThrow(/на первом этаже/);
    });

    it('отклоняет гармонический ряд без обрыва в шахте: он не безопасен навсегда', () => {
        // За 14 этажей гармоническая сумма не дотянет до 100, но дальше — да.
        expect(() => buildDescent(spec({ series: { kind: 'harmonic', scale: 1 }, limit: 100 })))
            .toThrow(/безопасность навсегда не доказана/);
    });

    it('принимает сходящийся ряд без обрыва, доказав оценку сверху', () => {
        const d = buildDescent(spec({ series: { kind: 'geometric', scale: 1, ratio: 0.5 }, limit: 2.5 }));
        expect(d.breaks).toBe(false);
        expect(d.safeDepth).toBe(MAX_FLOORS);
    });

    it('отклоняет неположительный предел', () => {
        expect(() => buildDescent(spec({ limit: 0 }))).toThrow(/положительным/);
    });
});

describe('забег', () => {
    const d = buildDescent(spec({ series: { kind: 'harmonic', scale: 1 }, limit: 3 }));

    it('на поверхности добычи нет', () => {
        const run = createRun();
        expect(run.floor).toBe(0);
        expect(loadOf(d, run)).toBe(0);
    });

    it('спуск накапливает добычу', () => {
        const run = runTo(d, 3);
        expect(run.floor).toBe(3);
        expect(loadOf(d, run)).toBeCloseTo(1 + 1 / 2 + 1 / 3, 12);
        expect(run.status).toBe('descending');
    });

    it('шаг за безопасную глубину рвёт верёвку', () => {
        const safe = runTo(d, d.safeDepth);
        expect(safe.status).toBe('descending');
        const tooFar = descend(d, safe);
        expect(tooFar.status).toBe('snapped');
        expect(tooFar.floor).toBe(d.safeDepth + 1);
    });

    it('после обрыва спускаться больше нельзя', () => {
        let run = runTo(d, d.safeDepth + 1);
        expect(canDescend(run)).toBe(false);
        run = descend(d, run);
        expect(run.floor).toBe(d.safeDepth + 1);
    });

    it('эвакуация замораживает забег', () => {
        const run = evacuate(runTo(d, 4));
        expect(run.status).toBe('evacuated');
        expect(descend(d, run)).toEqual(run);
        expect(evacuate(run)).toEqual(run);
    });

    it('глубже дна шахты не спуститься', () => {
        const deep = buildDescent(spec());
        let run = createRun();
        for (let i = 0; i < MAX_FLOORS + 5; i++) run = descend(deep, run);
        expect(run.floor).toBe(MAX_FLOORS);
    });

    it('исход не зависит от того, сколько раз прогонять', () => {
        const a = runTo(d, d.safeDepth + 1);
        const b = runTo(d, d.safeDepth + 1);
        expect(a).toEqual(b);
    });
});

describe('звёзды', () => {
    const d = buildDescent(spec({ series: { kind: 'harmonic', scale: 1 }, limit: 3 }));

    it('уход ровно с безопасной глубины — три', () => {
        expect(starsForRun(d, evacuate(runTo(d, d.safeDepth)))).toBe(3);
    });

    it('на этаж выше — две', () => {
        expect(starsForRun(d, evacuate(runTo(d, d.safeDepth - 1)))).toBe(2);
    });

    it('сильно раньше — одна', () => {
        expect(starsForRun(d, evacuate(runTo(d, 2)))).toBe(1);
    });

    it('оборванная верёвка — ноль, как бы глубоко ни зашёл', () => {
        expect(starsForRun(d, runTo(d, d.safeDepth + 1))).toBe(0);
    });

    it('уход с поверхности — ноль, добычи нет', () => {
        expect(starsForRun(d, evacuate(createRun()))).toBe(0);
    });

    it('пока не эвакуировался, звёзд нет', () => {
        expect(starsForRun(d, runTo(d, d.safeDepth))).toBe(0);
    });
});

describe('печать', () => {
    it('гармонический показывается дробью, а не десятичной', () => {
        expect(termLabel({ kind: 'harmonic', scale: 1 }, 7)).toBe('1/7');
    });

    it('степенной показывает знаменатель степенью', () => {
        expect(termLabel({ kind: 'power', scale: 1, power: 2 }, 3)).toBe('1/9');
    });

    it('на первом этаже печатается целое, а не «1/1»', () => {
        expect(termLabel({ kind: 'harmonic', scale: 1 }, 1)).toBe('1');
        expect(termLabel({ kind: 'power', scale: 1, power: 2 }, 1)).toBe('1');
        expect(termLabel({ kind: 'alternating', scale: 1, alternatingPower: 1 }, 1)).toBe('1');
    });

    it('масштаб больше единицы виден в числителе', () => {
        expect(termLabel({ kind: 'harmonic', scale: 2 }, 3)).toBe('2/3');
        expect(termLabel({ kind: 'harmonic', scale: 2 }, 1)).toBe('2');
    });

    it('знакочередующийся печатает типографский минус', () => {
        const s = { kind: 'alternating' as const, scale: 1, alternatingPower: 1 };
        expect(termLabel(s, 2)).toBe('−1/2');
        expect(termLabel(s, 2)).not.toContain('-');
    });

    it('вес печатается с запятой и тремя знаками', () => {
        expect(formatAmount(2.9289682)).toBe('2,929');
        expect(formatAmount(1)).toBe('1,000');
    });
});

describe('набор уровней', () => {
    it('все шесть собираются', () => {
        expect(DESCENT_LEVELS).toHaveLength(6);
        expect(new Set(DESCENT_LEVELS.map((l) => l.level_id)).size).toBe(6);
    });

    it('безопасная глубина каждого подтверждается независимым перебором', () => {
        for (const d of DESCENT_LEVELS) expect(d.safeDepth).toBe(bruteForceDepth(d));
    });

    it('ни одна сумма не подходит к пределу ближе запаса точности', () => {
        for (const d of DESCENT_LEVELS) {
            for (const s of d.sums) expect(Math.abs(s - d.limit)).toBeGreaterThan(SAFE_MARGIN);
        }
    });

    it('есть и уровни с обрывом, и безопасные до дна — иначе урок односторонний', () => {
        const kinds = new Set(DESCENT_LEVELS.map((l) => l.breaks));
        expect(kinds).toEqual(new Set([true, false]));
    });

    it('глубины разные — забег нельзя пройти одной привычкой', () => {
        expect(new Set(DESCENT_LEVELS.map((l) => l.safeDepth)).size).toBeGreaterThanOrEqual(4);
    });

    it('тиры не убывают по ходу списка', () => {
        const tiers = DESCENT_LEVELS.map((l) => l.tier);
        expect([...tiers].sort((a, b) => a - b)).toEqual(tiers);
    });

    it('гармоническая ловушка действительно ловушка: члены убывают, а верёвка рвётся', () => {
        const trap = getDescentById('id-2')!;
        expect(trap.series.kind).toBe('harmonic');
        expect(trap.terms.every((t, i) => i === 0 || t < trap.terms[i - 1])).toBe(true);
        expect(trap.breaks).toBe(true);
    });

    it('«сходится — не значит выдержит»: ряд сходится, но выше верёвки', () => {
        const d = getDescentById('id-5')!;
        // Сумма 1/n² сходится к π²/6 ≈ 1,645, а верёвка держит 1,5.
        expect(d.limit).toBeLessThan(Math.PI ** 2 / 6);
        expect(d.breaks).toBe(true);
    });

    it('поиск по id работает и не находит чужого', () => {
        expect(getDescentById('id-1')?.title).toBe('Первый спуск');
        expect(getDescentById('ex-1')).toBeUndefined();
    });
});
