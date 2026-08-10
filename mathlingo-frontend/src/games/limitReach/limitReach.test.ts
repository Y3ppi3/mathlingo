// src/games/limitReach/limitReach.test.ts
//
// Тесты «Дотянется ли». Главное: число шагов до цели считается формулой
// частичной суммы, а тест сверяет его с прямым накоплением шаг за шагом —
// если формула и накопление разойдутся, звёзды начнут врать.
import { describe, expect, it } from 'vitest';
import {
    MAX_STEPS, SAFE_MARGIN,
    buildReach, ceilingOf, describeCeiling, formatNumber, payoutAt, rankOf,
    stepsToReach, totalAfter,
    type GeneratorSpec, type ReachSpec,
} from './generator';
import { advance, createRun, launch, pick, skip, starsForRun, stepsToShow } from './engine';
import { REACH_LEVELS, getReachById } from './levels';

const spec = (over: Partial<ReachSpec> = {}): ReachSpec => ({
    level_id: 'test', title: 'Тест', tier: 1, story: '', target: 11, showCeiling: true,
    generators: [
        { label: 'А', a: 6, r: 0.5 },
        { label: 'Б', a: 4, r: 0.5 },
        { label: 'В', a: 3, r: 0.75 },
    ],
    ...over,
});

/** Независимое накопление шаг за шагом — без формулы частичной суммы. */
const bruteForceSteps = (gen: GeneratorSpec, target: number): number | null => {
    let sum = 0;
    for (let n = 1; n <= MAX_STEPS; n++) {
        sum += payoutAt(gen, n);
        if (sum >= target) return n;
    }
    return null;
};

describe('выплаты и суммы', () => {
    const gen = { label: 'А', a: 6, r: 0.5 };

    it('выплата уменьшается в r раз за шаг', () => {
        expect(payoutAt(gen, 1)).toBe(6);
        expect(payoutAt(gen, 2)).toBe(3);
        expect(payoutAt(gen, 3)).toBe(1.5);
    });

    it('шаги нумеруются с первого', () => {
        expect(() => payoutAt(gen, 0)).toThrow(/с первого/);
    });

    it('формула частичной суммы совпадает с прямым накоплением', () => {
        for (const g of [gen, { label: 'Б', a: 3, r: 0.9 }, { label: 'В', a: 2, r: 1 }]) {
            let sum = 0;
            for (let n = 1; n <= 40; n++) {
                sum += payoutAt(g, n);
                expect(totalAfter(g, n)).toBeCloseTo(sum, 9);
            }
        }
    });

    it('после нуля шагов накоплено ноль', () => {
        expect(totalAfter(gen, 0)).toBe(0);
        expect(() => totalAfter(gen, -1)).toThrow(/отрицательным/);
    });

    it('при r = 1 сумма растёт линейно', () => {
        expect(totalAfter({ label: 'Г', a: 2, r: 1 }, 5)).toBe(10);
    });
});

describe('потолок', () => {
    it('у сходящегося ряда равен a / (1 − r)', () => {
        expect(ceilingOf({ label: 'А', a: 6, r: 0.5 })).toBe(12);
        expect(ceilingOf({ label: 'Б', a: 3, r: 0.75 })).toBe(12);
    });

    it('при r ≥ 1 потолка нет', () => {
        expect(ceilingOf({ label: 'В', a: 1, r: 1 })).toBeNull();
        expect(ceilingOf({ label: 'Г', a: 1, r: 1.1 })).toBeNull();
    });

    it('сумма к потолку приближается, но не переходит его', () => {
        const gen = { label: 'А', a: 6, r: 0.5 };
        // Строго меньше — пока разрыв вообще представим в double. Примерно с
        // 53-го шага 1 − 0,5ⁿ округляется до единицы, и формула выдаёт ровно
        // потолок. На игру это не влияет: buildReach держит все суммы дальше
        // SAFE_MARGIN = 1e-4 от цели, то есть на девять порядков раньше.
        for (let n = 1; n <= 40; n++) expect(totalAfter(gen, n)).toBeLessThan(12);
        expect(totalAfter(gen, 40)).toBeCloseTo(12, 9);
    });

    it('насыщение формулы наступает много позже шага, на котором берётся цель', () => {
        const gen = { label: 'А', a: 6, r: 0.5 }; // потолок 12
        const target = 11;
        const saturates = Array.from({ length: 80 }, (_, i) => i + 1)
            .find((n) => totalAfter(gen, n) >= 12)!;
        expect(saturates).toBeGreaterThan(50);
        expect(stepsToReach(gen, target)!).toBeLessThan(saturates / 5);
        // Вердикт «дотянется или нет» держится на расстоянии ЦЕЛИ до потолка —
        // именно его и стережёт buildReach, а не расстояние суммы до потолка
        // (оно, наоборот, стремится к нулю, в этом весь смысл предела).
        expect(12 - target).toBeGreaterThan(SAFE_MARGIN);
    });

    it('печатается словами, когда его нет', () => {
        const gen = { label: 'Г', a: 1, r: 1, ceiling: null, steps: 5 };
        expect(describeCeiling(gen)).toBe('без потолка');
    });
});

describe('число шагов до цели', () => {
    it('совпадает с независимым накоплением', () => {
        const gens: GeneratorSpec[] = [
            { label: 'А', a: 6, r: 0.5 }, { label: 'Б', a: 3, r: 0.9 },
            { label: 'В', a: 2, r: 1 }, { label: 'Г', a: 1, r: 0.5 },
        ];
        for (const g of gens) {
            for (const target of [5, 11, 18, 30]) {
                expect(stepsToReach(g, target)).toBe(bruteForceSteps(g, target));
            }
        }
    });

    it('null, если потолок ниже цели — и это видно до первого шага', () => {
        expect(stepsToReach({ label: 'Б', a: 4, r: 0.5 }, 11)).toBeNull();
    });

    it('потолок ровно на цели тоже считается недостижимым', () => {
        // Сумма стремится к 12, но строго меньше неё на любом шаге.
        expect(stepsToReach({ label: 'А', a: 6, r: 0.5 }, 12)).toBeNull();
    });

    it('расходящийся ряд берёт любую цель', () => {
        expect(stepsToReach({ label: 'Г', a: 1, r: 1 }, 30)).toBe(30);
        expect(stepsToReach({ label: 'Д', a: 1, r: 1.1 }, 100)).not.toBeNull();
    });
});

describe('сборка уровня', () => {
    it('честный уровень собирается и знает пар', () => {
        const level = buildReach(spec());
        expect(level.par).toBe(4);
        expect(level.best).toEqual([0]);
        expect(level.options[1].steps).toBeNull();
    });

    it('отклоняет уровень, где никто не дотягивается', () => {
        expect(() => buildReach(spec({ target: 999 }))).toThrow(/не берётся ни одним/);
    });

    it('отклоняет потолок, совпавший с целью', () => {
        expect(() => buildReach(spec({ target: 12 }))).toThrow(/потолок .* совпал с целью/);
    });

    it('отклоняет сумму, легшую вплотную к цели', () => {
        // 6 + 3 = 9 ровно — номер шага стал бы вопросом точности.
        expect(() => buildReach(spec({ target: 9 }))).toThrow(/вплотную к цели/);
    });

    it('отклоняет повторяющиеся подписи', () => {
        expect(() => buildReach(spec({
            generators: [{ label: 'А', a: 6, r: 0.5 }, { label: 'А', a: 3, r: 0.75 }],
        }))).toThrow(/подписи .* повторяются/);
    });

    it('отклоняет неположительные параметры', () => {
        expect(() => buildReach(spec({
            generators: [{ label: 'А', a: 0, r: 0.5 }, { label: 'Б', a: 3, r: 0.75 }],
        }))).toThrow(/первая выплата/);
        expect(() => buildReach(spec({
            generators: [{ label: 'А', a: 6, r: 0 }, { label: 'Б', a: 3, r: 0.75 }],
        }))).toThrow(/множитель/);
    });

    it('со второго тира требует ловушку — кого-то, кто не дотянется', () => {
        expect(() => buildReach(spec({
            tier: 2, target: 8,
            generators: [{ label: 'А', a: 6, r: 0.5 }, { label: 'Б', a: 3, r: 0.75 }],
        }))).toThrow(/дотягиваются все/);
    });

    it('со второго тира не даёт выиграть самому щедрому', () => {
        expect(() => buildReach(spec({ tier: 2 }))).toThrow(/наибольшей первой выплатой/);
    });

    it('отклоняет слишком короткий и слишком длинный список', () => {
        expect(() => buildReach(spec({ generators: [{ label: 'А', a: 6, r: 0.5 }] })))
            .toThrow(/от 2 до 6/);
    });
});

describe('заход', () => {
    const level = buildReach(spec());

    it('пока не выбран генератор, запускать нечего', () => {
        const run = createRun();
        expect(run.picked).toBeNull();
        expect(launch(run)).toEqual(run);
    });

    it('выбор фиксируется, запуск переводит в прогон', () => {
        let run = pick(level, createRun(), 0);
        expect(run.picked).toBe(0);
        run = launch(run);
        expect(run.status).toBe('running');
    });

    it('после запуска выбор менять нельзя', () => {
        const run = launch(pick(level, createRun(), 0));
        expect(pick(level, run, 2).picked).toBe(0);
    });

    it('несуществующий индекс игнорируется', () => {
        expect(pick(level, createRun(), 9).picked).toBeNull();
        expect(pick(level, createRun(), -1).picked).toBeNull();
    });

    it('прогон доходит ровно до шага, на котором взята цель', () => {
        let run = launch(pick(level, createRun(), 0));
        expect(stepsToShow(level, run)).toBe(4);
        for (let i = 0; i < 10; i++) run = advance(level, run);
        expect(run.shown).toBe(4);
        expect(run.status).toBe('done');
    });

    it('промотка сразу доводит до конца', () => {
        const run = skip(level, launch(pick(level, createRun(), 0)));
        expect(run.status).toBe('done');
        expect(run.shown).toBe(4);
    });

    it('у недотянувшегося прогон всё равно конечен', () => {
        const run = skip(level, launch(pick(level, createRun(), 1)));
        expect(run.status).toBe('done');
        expect(run.shown).toBeGreaterThan(0);
    });
});

describe('звёзды', () => {
    const level = buildReach(spec());
    const play = (index: number) => skip(level, launch(pick(level, createRun(), index)));

    it('самый быстрый — три звезды', () => {
        expect(starsForRun(level, play(0))).toBe(3);
    });

    it('второй среди дотянувшихся — две', () => {
        expect(starsForRun(level, play(2))).toBe(2);
    });

    it('не дотянулся — ноль', () => {
        expect(starsForRun(level, play(1))).toBe(0);
    });

    it('пока прогон не окончен, звёзд нет', () => {
        expect(starsForRun(level, launch(pick(level, createRun(), 0)))).toBe(0);
    });

    it('место среди дотянувшихся считается верно', () => {
        expect(rankOf(level, 0)).toBe(0);
        expect(rankOf(level, 2)).toBe(1);
        expect(rankOf(level, 1)).toBeNull();
    });
});

describe('печать', () => {
    it('число печатается с запятой и без хвостовых нулей', () => {
        expect(formatNumber(12)).toBe('12');
        expect(formatNumber(11.25)).toBe('11,25');
        expect(formatNumber(33.333333)).toBe('33,333');
    });
});

describe('набор уровней', () => {
    it('все шесть собираются', () => {
        expect(REACH_LEVELS).toHaveLength(6);
        expect(new Set(REACH_LEVELS.map((l) => l.level_id)).size).toBe(6);
    });

    it('тиры не убывают по ходу списка', () => {
        const tiers = REACH_LEVELS.map((l) => l.tier);
        expect([...tiers].sort((a, b) => a - b)).toEqual(tiers);
    });

    it('число шагов на каждом уровне подтверждается независимым накоплением', () => {
        for (const level of REACH_LEVELS) {
            for (const gen of level.options) {
                expect(gen.steps).toBe(bruteForceSteps(gen, level.target));
            }
        }
    });

    it('ничто не лежит вплотную к цели', () => {
        for (const level of REACH_LEVELS) {
            for (const gen of level.options) {
                if (gen.ceiling !== null) {
                    expect(Math.abs(gen.ceiling - level.target)).toBeGreaterThan(SAFE_MARGIN);
                }
                for (let n = 1; n <= 60; n++) {
                    expect(Math.abs(totalAfter(gen, n) - level.target)).toBeGreaterThan(SAFE_MARGIN);
                }
            }
        }
    });

    it('со второго тира есть ловушка и «щедрый» не выигрывает', () => {
        for (const level of REACH_LEVELS.filter((l) => l.tier >= 2)) {
            expect(level.options.some((o) => o.steps === null)).toBe(true);
            const richest = level.options.reduce((acc, o, i) => (o.a > level.options[acc].a ? i : acc), 0);
            expect(level.best).not.toContain(richest);
            expect(level.best).toHaveLength(1);
        }
    });

    it('с третьего тира потолки скрыты — их считает игрок', () => {
        for (const level of REACH_LEVELS.filter((l) => l.tier >= 3)) {
            expect(level.showCeiling).toBe(false);
        }
    });

    it('расходящийся генератор цель берёт, но не выигрывает: без потолка ≠ быстрее', () => {
        const level = getReachById('lr-6')!;
        const divergent = level.options.find((o) => o.ceiling === null)!;
        expect(divergent.steps).not.toBeNull();
        expect(level.best).not.toContain(level.options.indexOf(divergent));
        expect(divergent.steps!).toBeGreaterThan(level.par);
    });

    it('поиск по id работает и не находит чужого', () => {
        expect(getReachById('lr-1')?.title).toBe('Первый заход');
        expect(getReachById('dk-1')).toBeUndefined();
    });
});
