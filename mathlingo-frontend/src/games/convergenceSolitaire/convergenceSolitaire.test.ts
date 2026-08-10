import { describe, expect, it } from 'vitest';
import { add, eq, format, frac, isExact, lessThanOne, mul, powFrac, toNumber } from './fraction';
import {
    HORIZON, POOL, deckById, firstDifference, isExactUpTo, parFor, sampleOf, termOf, twinOf,
    verdictOf,
} from './decks';
import {
    CONVERGENCE_SOLITAIRE_LEVELS, CONVERGENCE_SOLITAIRE_SPECS, buildLevel, getLevelById,
    type SolitaireLevelSpec,
} from './levels';
import {
    allAnswered, allCorrect, answer, createRun, deviationFor, isCorrect, openCards, openNext,
    partialSums, starsForRun, totalDeviation, wasGuess,
} from './engine';

const cards = (deckId: string, count: number) =>
    Array.from({ length: count }, (_, i) => format(termOf(deckById(deckId)!, i + 1)));

// — Дроби —

describe('дроби', () => {
    it('сокращаются и держат знак в числителе', () => {
        expect(frac(2, 4)).toEqual({ num: 1, den: 2 });
        expect(frac(1, -2)).toEqual({ num: -1, den: 2 });
        expect(frac(-4, -6)).toEqual({ num: 2, den: 3 });
        expect(frac(0, 5)).toEqual({ num: 0, den: 1 });
    });

    it('складываются и умножаются точно', () => {
        expect(add(frac(1, 3), frac(1, 6))).toEqual({ num: 1, den: 2 });
        expect(mul(frac(2, 3), frac(3, 4))).toEqual({ num: 1, den: 2 });
        expect(powFrac(frac(2, 3), 3)).toEqual({ num: 8, den: 27 });
        expect(powFrac(frac(5, 7), 0)).toEqual({ num: 1, den: 1 });
    });

    it('одна десятая плюс две десятых — ровно три десятых, без хвоста float', () => {
        expect(eq(add(frac(1, 10), frac(2, 10)), frac(3, 10))).toBe(true);
        expect(toNumber(frac(1, 10)) + toNumber(frac(2, 10))).not.toBe(0.3);
    });

    it('ругается на нулевой знаменатель и нецелые', () => {
        expect(() => frac(1, 0)).toThrow(/знаменателем ноль/);
        expect(() => frac(1.5, 2)).toThrow(/не из целых/);
    });

    it('сравнение с единицей смотрит на модуль', () => {
        expect(lessThanOne(frac(2, 3))).toBe(true);
        expect(lessThanOne(frac(-2, 3))).toBe(true);
        expect(lessThanOne(frac(3, 2))).toBe(false);
        expect(lessThanOne(frac(1))).toBe(false);
    });

    it('печатается по-человечески', () => {
        expect(format(frac(3))).toBe('3');
        expect(format(frac(-1, 2))).toBe('−1/2'); // типографский минус, не дефис
        expect(format(frac(-3))).toBe('−3');
    });

    it('образец колоды собирается из её же карт', () => {
        expect(sampleOf(deckById('harm')!)).toBe('1, 1/2, 1/3, 1/4 …');
        expect(sampleOf(deckById('alt-harm')!, 3)).toBe('1, −1/2, 1/3 …');
    });

    it('видит выход за точные целые', () => {
        expect(isExact(frac(1, 3))).toBe(true);
        expect(isExact({ num: 1, den: 2 ** 60 })).toBe(false);
    });
});

// — Колоды —

describe('колоды', () => {
    it('сдают ожидаемые карты', () => {
        expect(cards('harm', 5)).toEqual(['1', '1/2', '1/3', '1/4', '1/5']);
        expect(cards('geo-half', 5)).toEqual(['1', '1/2', '1/4', '1/8', '1/16']);
        expect(cards('alt-harm', 4)).toEqual(['1', '−1/2', '1/3', '−1/4']);
        expect(cards('harm-tail', 4)).toEqual(['1/2', '1/3', '1/4', '1/5']);
        expect(cards('geo-2-3-tail', 4)).toEqual(['1/2', '1/3', '2/9', '4/27']);
        expect(cards('p2', 4)).toEqual(['1', '1/4', '1/9', '1/16']);
        expect(cards('const-one', 3)).toEqual(['1', '1', '1']);
        expect(cards('geo-grow', 3)).toEqual(['1', '3/2', '9/4']);
    });

    it('знают свой ответ по школьным критериям', () => {
        const verdicts = Object.fromEntries(POOL.map((deck) => [deck.id, verdictOf(deck)]));
        expect(verdicts).toEqual({
            'geo-half': 'converges',
            'geo-third': 'converges',
            'geo-2-3': 'converges',
            'geo-3-4': 'converges',
            'geo-grow': 'diverges',
            'geo-half-tail': 'converges',
            'geo-2-3-tail': 'converges',
            harm: 'diverges',
            'harm-tail': 'diverges',
            p2: 'converges',
            p3: 'converges',
            'alt-harm': 'converges',
            'alt-p2': 'converges',
            'const-one': 'diverges',
        });
    });

    it('гармоническая и знакочередующаяся гармоническая — главный контраст темы', () => {
        // Модули одинаковые, ответы разные: «члены → 0» ничего не гарантирует.
        for (let n = 1; n <= 6; n += 1) {
            expect(Math.abs(toNumber(termOf(deckById('harm')!, n))))
                .toBe(Math.abs(toNumber(termOf(deckById('alt-harm')!, n))));
        }
        expect(verdictOf(deckById('harm')!)).toBe('diverges');
        expect(verdictOf(deckById('alt-harm')!)).toBe('converges');
    });

    it('id колод уникальны, и в наборе есть оба ответа', () => {
        expect(new Set(POOL.map((d) => d.id)).size).toBe(POOL.length);
        expect(POOL.some((d) => verdictOf(d) === 'converges')).toBe(true);
        expect(POOL.some((d) => verdictOf(d) === 'diverges')).toBe(true);
    });

    it('все карты набора считаются точно на всю глубину сравнения', () => {
        for (const deck of POOL) expect(isExactUpTo(deck, HORIZON)).toBe(true);
    });
});

describe('firstDifference', () => {
    it('находит первую несовпавшую карту', () => {
        const half = deckById('geo-half')!;
        const harmonic = deckById('harm')!;
        // 1 и 1/2 совпадают, расходятся на третьей: 1/4 против 1/3.
        expect(firstDifference(half, harmonic)).toBe(3);
        expect(firstDifference(half, deckById('const-one')!)).toBe(2);
        expect(firstDifference(half, deckById('harm-tail')!)).toBe(1);
    });

    it('колода не отличается сама от себя', () => {
        expect(firstDifference(deckById('p2')!, deckById('p2')!)).toBe(HORIZON + 1);
    });
});

describe('par и двойник', () => {
    it('на всех колодах набора совпадает с прямым перебором', () => {
        for (const deck of POOL) {
            const verdict = verdictOf(deck);
            let expected = 0;
            for (const other of POOL) {
                if (verdictOf(other) === verdict) continue;
                expected = Math.max(expected, firstDifference(deck, other));
            }
            expect(parFor(deck)).toBe(expected);
        }
    });

    it('двойник и правда держится до самой par-карты, а с неё расходится', () => {
        for (const deck of POOL) {
            const { deck: twin, at } = twinOf(deck);
            expect(verdictOf(twin)).not.toBe(verdictOf(deck));
            for (let n = 1; n < at; n += 1) {
                expect(eq(termOf(deck, n), termOf(twin, n))).toBe(true);
            }
            expect(eq(termOf(deck, at), termOf(twin, at))).toBe(false);
        }
    });

    it('гармоническую от геометрической отличает только третья карта', () => {
        expect(parFor(deckById('harm')!)).toBe(3);
        expect(parFor(deckById('geo-half')!)).toBe(3);
        expect(twinOf(deckById('harm')!).deck.id).toBe('geo-half');
        expect(twinOf(deckById('geo-half')!).deck.id).toBe('harm');
    });
});

// — Уровни —

describe('уровни', () => {
    it('все пять собираются', () => {
        expect(CONVERGENCE_SOLITAIRE_LEVELS).toHaveLength(5);
        expect(CONVERGENCE_SOLITAIRE_LEVELS.map((l) => l.level_id))
            .toEqual(['cs-1', 'cs-2', 'cs-3', 'cs-4', 'cs-5']);
    });

    it('спеки и собранные раскладки не разъехались', () => {
        expect(CONVERGENCE_SOLITAIRE_LEVELS.map((l) => l.title))
            .toEqual(CONVERGENCE_SOLITAIRE_SPECS.map((s) => s.title));
    });

    it('в каждой раздаче можно и перестраховаться, и ответить вовремя', () => {
        for (const level of CONVERGENCE_SOLITAIRE_LEVELS) {
            for (const deal of level.deals) {
                expect(deal.par).toBeGreaterThanOrEqual(1);
                expect(deal.par).toBeLessThan(deal.cards);
            }
        }
    });

    it('подсказки есть только на первом тире', () => {
        for (const level of CONVERGENCE_SOLITAIRE_LEVELS) {
            const hinted = level.showRatio || level.showAmbiguityHint;
            expect(hinted).toBe(level.tier === 1);
        }
    });

    it('раздач становится больше с тиром', () => {
        expect(CONVERGENCE_SOLITAIRE_LEVELS.map((l) => l.deals.length)).toEqual([1, 1, 2, 2, 3]);
    });

    it('первые две раскладки начинаются одинаково, а ответы разные', () => {
        const first = CONVERGENCE_SOLITAIRE_LEVELS[0].deals[0];
        const second = CONVERGENCE_SOLITAIRE_LEVELS[1].deals[0];
        expect(eq(termOf(first.deck, 1), termOf(second.deck, 1))).toBe(true);
        expect(eq(termOf(first.deck, 2), termOf(second.deck, 2))).toBe(true);
        expect(first.verdict).not.toBe(second.verdict);
        expect(first.par).toBe(3);
        expect(second.par).toBe(3);
    });

    it('отвергает колоду не из набора', () => {
        const spec: SolitaireLevelSpec = {
            level_id: 'x', title: 'X', tier: 1, story: '',
            showRatio: false, showAmbiguityHint: false,
            deals: [{ deck: 'нет-такой', cards: 5 }],
        };
        expect(() => buildLevel(spec)).toThrow(/нет в наборе/);
    });

    it('отвергает раздачу, где ответ определяется на последней карте', () => {
        const spec: SolitaireLevelSpec = {
            level_id: 'x', title: 'X', tier: 1, story: '',
            showRatio: false, showAmbiguityHint: false,
            deals: [{ deck: 'harm', cards: 3 }], // par = 3
        };
        expect(() => buildLevel(spec)).toThrow(/перестраховаться будет негде/);
    });

    it('отвергает пустую раскладку и повтор колоды', () => {
        const base: SolitaireLevelSpec = {
            level_id: 'x', title: 'X', tier: 1, story: '',
            showRatio: false, showAmbiguityHint: false, deals: [],
        };
        expect(() => buildLevel(base)).toThrow(/ни одной раздачи/);
        expect(() => buildLevel({
            ...base, deals: [{ deck: 'p2', cards: 5 }, { deck: 'p2', cards: 5 }],
        })).toThrow(/сдана дважды/);
    });

    it('getLevelById находит раскладку и молчит про несуществующую', () => {
        expect(getLevelById('cs-3')?.title).toBe('Знак решает');
        expect(getLevelById('cs-99')).toBeUndefined();
    });
});

// — Движок —

const level1 = CONVERGENCE_SOLITAIRE_LEVELS[0];
const level3 = CONVERGENCE_SOLITAIRE_LEVELS[2];

const openTo = (level = level1, run = createRun(level), index = 0, target = 1) => {
    let current = run;
    while (current.deals[index].opened < target) current = openNext(level, current, index);
    return current;
};

describe('createRun и openNext', () => {
    it('первая карта уже на столе', () => {
        const run = createRun(level3);
        expect(run.deals.map((d) => d.opened)).toEqual([1, 1]);
        expect(run.deals.every((d) => d.verdict === null)).toBe(true);
    });

    it('открывает по одной и упирается в конец колоды', () => {
        let run = openTo(level1, createRun(level1), 0, level1.deals[0].cards);
        expect(run.deals[0].opened).toBe(level1.deals[0].cards);
        const before = run;
        run = openNext(level1, run, 0);
        expect(run).toBe(before);
    });

    it('после ответа карты больше не открываются', () => {
        const run = answer(level1, createRun(level1), 0, 'diverges');
        expect(openNext(level1, run, 0)).toBe(run);
    });

    it('молчит на несуществующей раздаче', () => {
        const run = createRun(level1);
        expect(openNext(level1, run, 9)).toBe(run);
        expect(answer(level1, run, 9, 'converges')).toBe(run);
    });

    it('ответ не переписывается', () => {
        const run = answer(level1, createRun(level1), 0, 'converges');
        expect(answer(level1, run, 0, 'diverges')).toBe(run);
    });
});

describe('карты и стопка', () => {
    it('показывает ровно открытые карты', () => {
        const run = openTo(level1, createRun(level1), 0, 3);
        expect(openCards(level1.deals[0], run.deals[0]).map(format)).toEqual(['1', '1/2', '1/3']);
    });

    it('частичные суммы точные', () => {
        const run = openTo(level1, createRun(level1), 0, 3);
        expect(partialSums(level1.deals[0], run.deals[0]).map(format)).toEqual(['1', '3/2', '11/6']);
    });
});

describe('оценка раздачи', () => {
    it('верный ответ ровно на своей карте — без промаха', () => {
        const deal = level1.deals[0];
        let run = openTo(level1, createRun(level1), 0, deal.par);
        run = answer(level1, run, 0, deal.verdict);
        expect(isCorrect(deal, run.deals[0])).toBe(true);
        expect(deviationFor(deal, run.deals[0])).toBe(0);
        expect(wasGuess(deal, run.deals[0])).toBe(false);
    });

    it('ответ раньше времени считается угадыванием', () => {
        const deal = level1.deals[0];
        const run = answer(level1, createRun(level1), 0, deal.verdict);
        expect(isCorrect(deal, run.deals[0])).toBe(true);
        expect(wasGuess(deal, run.deals[0])).toBe(true);
        expect(deviationFor(deal, run.deals[0])).toBe(deal.par - 1);
    });

    it('перестраховка — тоже промах, но не угадывание', () => {
        const deal = level1.deals[0];
        let run = openTo(level1, createRun(level1), 0, deal.par + 1);
        run = answer(level1, run, 0, deal.verdict);
        expect(wasGuess(deal, run.deals[0])).toBe(false);
        expect(deviationFor(deal, run.deals[0])).toBe(1);
    });
});

describe('звёзды', () => {
    const play = (level = level1, at: (deal: typeof level1.deals[0]) => number, correct = true) => {
        let run = createRun(level);
        level.deals.forEach((deal, index) => {
            run = openTo(level, run, index, at(deal));
            const verdict = correct
                ? deal.verdict
                : (deal.verdict === 'converges' ? 'diverges' : 'converges');
            run = answer(level, run, index, verdict);
        });
        return run;
    };

    it('без ответов звёзд нет', () => {
        expect(starsForRun(level3, createRun(level3))).toBe(0);
        expect(allAnswered(createRun(level3))).toBe(false);
    });

    it('всё вовремя и верно — три звезды на каждой раскладке', () => {
        for (const level of CONVERGENCE_SOLITAIRE_LEVELS) {
            const run = play(level, (deal) => deal.par);
            expect(allCorrect(level, run)).toBe(true);
            expect(totalDeviation(level, run)).toBe(0);
            expect(starsForRun(level, run)).toBe(3);
        }
    });

    it('перестраховка на карту в каждой раздаче — две звезды', () => {
        for (const level of CONVERGENCE_SOLITAIRE_LEVELS) {
            const run = play(level, (deal) => deal.par + 1);
            expect(totalDeviation(level, run)).toBe(level.deals.length);
            expect(starsForRun(level, run)).toBe(2);
        }
    });

    it('перестраховка на две карты — одна звезда', () => {
        for (const level of CONVERGENCE_SOLITAIRE_LEVELS) {
            const run = play(level, (deal) => Math.min(deal.cards, deal.par + 2));
            expect(starsForRun(level, run)).toBe(1);
        }
    });

    it('неверный ответ обнуляет всю раскладку', () => {
        for (const level of CONVERGENCE_SOLITAIRE_LEVELS) {
            const run = play(level, (deal) => deal.par, false);
            expect(starsForRun(level, run)).toBe(0);
        }
    });

    it('угадать с первой карты и получить три звезды нельзя', () => {
        for (const level of CONVERGENCE_SOLITAIRE_LEVELS) {
            const run = play(level, () => 1);
            expect(allCorrect(level, run)).toBe(true);
            expect(starsForRun(level, run)).toBeLessThan(3);
        }
    });
});
