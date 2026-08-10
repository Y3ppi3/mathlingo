// src/games/convergenceSolitaire/engine.ts
//
// Машина состояний раскладки. Чистая и иммутабельная: каждое действие
// возвращает НОВОЕ состояние, компонент только рисует.
//
// Каждая раздача решается отдельно и открывается сразу: колоды между собой
// никак не связаны, поэтому прятать разбор первой до конца уровня было бы
// вредно — на ней и учатся ко второй.
//
// Провала нет. Ответ раньше времени — это разбор «до этой карты так же
// выглядела вот эта колода», а не проигрыш.
import { termOf, type Verdict } from './decks';
import { add, frac, type Fraction } from './fraction';
import type { Deal, SolitaireLevel } from './levels';

export interface DealRun {
    /** Сколько карт открыто; первая лежит на столе сразу. */
    opened: number;
    verdict: Verdict | null;
}

export interface SolitaireRun {
    deals: DealRun[];
}

export const createRun = (level: SolitaireLevel): SolitaireRun => ({
    deals: level.deals.map(() => ({ opened: 1, verdict: null })),
});

export const openNext = (level: SolitaireLevel, run: SolitaireRun, index: number): SolitaireRun => {
    const deal = level.deals[index];
    if (!deal) return run;
    const current = run.deals[index];
    if (current.verdict !== null) return run;
    if (current.opened >= deal.cards) return run;

    const deals = [...run.deals];
    deals[index] = { ...current, opened: current.opened + 1 };
    return { deals };
};

export const answer = (
    level: SolitaireLevel, run: SolitaireRun, index: number, verdict: Verdict,
): SolitaireRun => {
    const deal = level.deals[index];
    if (!deal) return run;
    if (run.deals[index].verdict !== null) return run;

    const deals = [...run.deals];
    deals[index] = { ...deals[index], verdict };
    return { deals };
};

export const allAnswered = (run: SolitaireRun): boolean =>
    run.deals.every((deal) => deal.verdict !== null);

/** Открытые карты раздачи. */
export const openCards = (deal: Deal, run: DealRun): Fraction[] =>
    Array.from({ length: run.opened }, (_, i) => termOf(deal.deck, i + 1));

/** Частичные суммы по открытым картам — та самая растущая стопка. */
export const partialSums = (deal: Deal, run: DealRun): Fraction[] => {
    const sums: Fraction[] = [];
    let total = frac(0);
    for (const card of openCards(deal, run)) {
        total = add(total, card);
        sums.push(total);
    }
    return sums;
};

export const isCorrect = (deal: Deal, run: DealRun): boolean => run.verdict === deal.verdict;

/**
 * Насколько промахнулись мимо момента определённости. Ноль — ответ ровно тогда,
 * когда он стал определён.
 */
export const deviationFor = (deal: Deal, run: DealRun): number =>
    (run.verdict === null ? 0 : Math.abs(run.opened - deal.par));

/** Ответили раньше, чем ответ мог быть определён, — то есть угадали. */
export const wasGuess = (deal: Deal, run: DealRun): boolean =>
    run.verdict !== null && run.opened < deal.par;

export const totalDeviation = (level: SolitaireLevel, run: SolitaireRun): number =>
    level.deals.reduce((sum, deal, index) => sum + deviationFor(deal, run.deals[index]), 0);

export const allCorrect = (level: SolitaireLevel, run: SolitaireRun): boolean =>
    level.deals.every((deal, index) => isCorrect(deal, run.deals[index]));

/**
 * Звёзды: ответы верны и каждый дан ровно на своей карте — три; верны и в
 * среднем промах не больше карты на раздачу — две; просто верны — одна.
 * Хоть один неверный ответ — ноль.
 */
export const starsForRun = (level: SolitaireLevel, run: SolitaireRun): 0 | 1 | 2 | 3 => {
    if (!allAnswered(run)) return 0;
    if (!allCorrect(level, run)) return 0;
    const total = totalDeviation(level, run);
    if (total === 0) return 3;
    return total <= level.deals.length ? 2 : 1;
};
