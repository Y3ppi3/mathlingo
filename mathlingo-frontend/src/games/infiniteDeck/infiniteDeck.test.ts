// src/games/infiniteDeck/infiniteDeck.test.ts
//
// Тесты «Бесконечной колоды». Главное, что здесь проверяется, — что порядок
// розыгрыша ДЕЙСТВИТЕЛЬНО решает: на это жаловался сам роадмап (раздел 6 Q2),
// и ради этого коридор поставлен на промежуточные суммы, а не на итоговую.
import { describe, expect, it } from 'vitest';
import {
    SAFE_MARGIN, buildDeck, formatSum, formatValue, orderFeasible,
    reachableMasks, valuesFor,
    type DeckSpec,
} from './deck';
import {
    canPlay, chooseX, createRun, finish, hasLegalMove, inTarget, planOf,
    play, starsForRun, sumAfter, sumOf, undo,
} from './engine';
import { DECK_LEVELS, getDeckById } from './levels';

const spec = (over: Partial<DeckSpec> = {}): DeckSpec => ({
    level_id: 'test', title: 'Тест', tier: 1, story: '',
    coefficients: [1, 1, 1, 1, 1], xOptions: [0.5],
    corridorLo: -1, corridorHi: 2, targetLo: 1.62, targetHi: 1.7, ...over,
});

/** Независимый перебор перестановок: правда ли набор проходим хоть как-то. */
const anyOrderWorks = (level: { corridorLo: number; corridorHi: number }, cards: number[]): boolean => {
    const permute = (rest: number[], acc: number[]): boolean => {
        if (rest.length === 0) return orderFeasible(level as DeckSpec, acc);
        return rest.some((c, i) => permute(rest.filter((_, j) => j !== i), [...acc, c]));
    };
    return permute(cards, []);
};

describe('значения карт', () => {
    it('карта k стоит c_k · xᵏ', () => {
        expect(valuesFor(spec(), 0.5)).toEqual([1, 0.5, 0.25, 0.125, 0.0625]);
    });

    it('при большом x карты растут, а не убывают', () => {
        const v = valuesFor(spec(), 1.25);
        expect(v[4]).toBeGreaterThan(v[0]);
    });

    it('знак коэффициента даёт знакочередование', () => {
        const v = valuesFor(spec({ coefficients: [1, -1, 1] }), 0.5);
        expect(v).toEqual([1, -0.5, 0.25]);
    });
});

describe('печать', () => {
    it('значение карты всегда со знаком, минус типографский', () => {
        expect(formatValue(0.25)).toBe('+0,250');
        expect(formatValue(-0.5)).toBe('−0,500');
        expect(formatValue(-0.5)).not.toContain('-');
    });

    it('сумма печатается без обязательного плюса', () => {
        expect(formatSum(1.75)).toBe('1,750');
        expect(formatSum(-0.25)).toBe('−0,250');
    });
});

describe('коридор и достижимость', () => {
    const level = buildDeck(spec({
        coefficients: [1, -1, 1, -1, 1], tier: 3,
        corridorLo: -0.2, corridorHi: 1.2, targetLo: 0.55, targetHi: 0.63,
    }));

    it('порядок «сначала минусы» ломается о нижнюю границу', () => {
        // 1, −0,5, +0,25 — сумма 0,75, но с −0,5 начинать нельзя.
        expect(orderFeasible(level, [-0.5, 1, 0.25])).toBe(false);
        expect(orderFeasible(level, [1, -0.5, 0.25])).toBe(true);
    });

    it('достижимость подмножества совпадает с перебором перестановок', () => {
        const values = valuesFor(level, 0.5);
        const reachable = reachableMasks(level, values);
        for (let mask = 0; mask < 1 << values.length; mask++) {
            const cards = values.filter((_, i) => mask & (1 << i));
            expect(reachable[mask]).toBe(anyOrderWorks(level, cards));
        }
    });

    it('пустой набор достижим, пока ноль лежит в коридоре', () => {
        expect(reachableMasks(level, valuesFor(level, 0.5))[0]).toBe(true);
    });
});

describe('сборка уровня', () => {
    it('честный уровень собирается и знает пар', () => {
        const level = buildDeck(spec());
        expect(level.par).toBe(3);
        expect(level.plans).toHaveLength(1);
        expect(level.plans[0].solvable).toBe(true);
    });

    it('отклоняет цель вне коридора', () => {
        expect(() => buildDeck(spec({ targetLo: 5, targetHi: 6 }))).toThrow(/внутри коридора/);
    });

    it('отклоняет коридор, не содержащий ноль', () => {
        expect(() => buildDeck(spec({ corridorLo: 0.5 }))).toThrow(/ноль должен лежать/);
    });

    it('отклоняет недостижимую цель', () => {
        expect(() => buildDeck(spec({ targetLo: 1.95, targetHi: 1.99 }))).toThrow(/недостижима/);
    });

    it('отклоняет цель, которая берётся одной картой', () => {
        expect(() => buildDeck(spec({ targetLo: 0.9, targetHi: 1.1 }))).toThrow(/одной картой/);
    });

    it('отклоняет сумму, легшую вплотную к границе', () => {
        // При x = 1 сумма двух карт ровно 2 — это и есть верх коридора.
        expect(() => buildDeck(spec({ xOptions: [1], corridorHi: 2, targetLo: 1.4, targetHi: 1.6 })))
            .toThrow(/вплотную к границе/);
    });

    it('со второго тира требует, чтобы какой-то x был тупиковым', () => {
        expect(() => buildDeck(spec({ tier: 2, xOptions: [0.5, 0.75] })))
            .toThrow(/выбор параметра ничего не решает/);
    });

    it('с третьего тира требует, чтобы порядок решал', () => {
        // Все карты положительные — любой порядок проходит одинаково.
        expect(() => buildDeck(spec({ tier: 3 })))
            .toThrow(/при любом очевидном порядке/);
    });

    it('отклоняет слишком короткую и слишком длинную колоду', () => {
        expect(() => buildDeck(spec({ coefficients: [1, 1] }))).toThrow(/от 3 до 12/);
        expect(() => buildDeck(spec({ coefficients: new Array(13).fill(1) }))).toThrow(/от 3 до 12/);
    });
});

describe('забег', () => {
    const level = buildDeck(spec());

    it('свежий забег начинается с нуля и первого x', () => {
        const run = createRun(level);
        expect(sumOf(level, run)).toBe(0);
        expect(run.x).toBe(0.5);
        expect(run.played).toEqual([]);
    });

    it('карта прибавляется к сумме', () => {
        const run = play(level, createRun(level), 0);
        expect(sumOf(level, run)).toBe(1);
        expect(run.played).toEqual([0]);
    });

    it('одну карту нельзя сыграть дважды', () => {
        let run = play(level, createRun(level), 0);
        run = play(level, run, 0);
        expect(run.played).toEqual([0]);
    });

    it('ход, выводящий за коридор, не проходит', () => {
        const wide = buildDeck(spec({ coefficients: [1, 1, 1, 1], corridorHi: 1.4, targetLo: 1.2, targetHi: 1.4 }));
        let run = createRun(wide);
        run = play(wide, run, 0); // 1
        expect(canPlay(wide, run, 1)).toBe(false); // 1 + 0,5 = 1,5 > 1,4
        expect(play(wide, run, 1)).toEqual(run);
    });

    it('sumAfter показывает, куда уедет сумма, не двигая её', () => {
        const run = createRun(level);
        expect(sumAfter(level, run, 1)).toBe(0.5);
        expect(sumOf(level, run)).toBe(0);
    });

    it('отмена возвращает последний ход', () => {
        let run = play(level, play(level, createRun(level), 0), 1);
        expect(run.played).toEqual([0, 1]);
        run = undo(run);
        expect(run.played).toEqual([0]);
        expect(undo(undo(run)).played).toEqual([]);
    });

    it('выбор x меняет номиналы, но только до первого хода', () => {
        const multi = buildDeck(spec({ tier: 2, xOptions: [0.5, 0.75, 1], corridorHi: 2.2 }));
        let run = chooseX(multi, createRun(multi), 0.75);
        expect(run.x).toBe(0.75);
        expect(planOf(multi, run).values[1]).toBe(0.75);
        run = play(multi, run, 0);
        expect(chooseX(multi, run, 0.5).x).toBe(0.75);
    });

    it('после завершения ходов больше нет', () => {
        const run = finish(play(level, createRun(level), 0));
        expect(play(level, run, 1)).toEqual(run);
        expect(undo(run)).toEqual(run);
    });

    it('видно, остались ли вообще ходы', () => {
        expect(hasLegalMove(level, createRun(level))).toBe(true);
    });
});

describe('звёзды', () => {
    const level = buildDeck(spec());
    const playAll = (indices: number[]) => {
        let run = createRun(level);
        for (const i of indices) run = play(level, run, i);
        return finish(run);
    };

    // Цель 1,62…1,70 при картах 1; 0,5; 0,25; 0,125; 0,0625.
    // Минимум — три карты: 1 + 0,5 + 0,125 = 1,625.
    it('цель минимальным числом карт — три', () => {
        const run = playAll([0, 1, 3]);
        expect(inTarget(level, run)).toBe(true);
        expect(starsForRun(level, run)).toBe(3);
    });

    it('лишняя карта — две', () => {
        const run = playAll([0, 1, 3, 4]); // 1,6875 — тоже в цели, но карт четыре
        expect(inTarget(level, run)).toBe(true);
        expect(starsForRun(level, run)).toBe(2);
    });

    it('перелёт мимо цели — ноль, сколько бы карт ни ушло', () => {
        const run = playAll([0, 1, 2]); // 1,75 — выше цели
        expect(inTarget(level, run)).toBe(false);
        expect(starsForRun(level, run)).toBe(0);
    });

    it('не добрал до цели — ноль', () => {
        expect(starsForRun(level, playAll([0]))).toBe(0);
    });

    it('пока не завершил, звёзд нет', () => {
        let run = createRun(level);
        for (const i of [0, 1, 3]) run = play(level, run, i);
        expect(inTarget(level, run)).toBe(true);
        expect(starsForRun(level, run)).toBe(0);
    });
});

describe('набор уровней', () => {
    it('все шесть собираются', () => {
        expect(DECK_LEVELS).toHaveLength(6);
        expect(new Set(DECK_LEVELS.map((l) => l.level_id)).size).toBe(6);
    });

    it('тиры не убывают по ходу списка', () => {
        const tiers = DECK_LEVELS.map((l) => l.tier);
        expect([...tiers].sort((a, b) => a - b)).toEqual(tiers);
    });

    it('на каждом уровне цель достижима и не одной картой', () => {
        for (const l of DECK_LEVELS) {
            expect(l.plans.some((p) => p.solvable)).toBe(true);
            expect(l.par).toBeGreaterThanOrEqual(2);
        }
    });

    it('со второго тира выбор x что-то решает: есть тупиковый вариант', () => {
        for (const l of DECK_LEVELS.filter((x) => x.tier >= 2 && x.xOptions.length > 1)) {
            expect(l.plans.some((p) => !p.solvable)).toBe(true);
        }
    });

    it('с третьего тира порядок решает', () => {
        for (const l of DECK_LEVELS.filter((x) => x.tier >= 3)) {
            expect(l.plans.some((p) => p.solvable && p.orderMatters)).toBe(true);
        }
    });

    it('ни одна достижимая сумма не лежит вплотную к границе', () => {
        for (const l of DECK_LEVELS) {
            for (const plan of l.plans) {
                const total = 1 << plan.values.length;
                for (let mask = 0; mask < total; mask++) {
                    let sum = 0;
                    for (let i = 0; i < plan.values.length; i++) if (mask & (1 << i)) sum += plan.values[i];
                    for (const edge of [l.corridorLo, l.corridorHi, l.targetLo, l.targetHi]) {
                        expect(Math.abs(sum - edge)).toBeGreaterThan(SAFE_MARGIN);
                    }
                }
            }
        }
    });

    it('поиск по id работает и не находит чужого', () => {
        expect(getDeckById('dk-1')?.title).toBe('Первая рука');
        expect(getDeckById('id-1')).toBeUndefined();
    });
});
