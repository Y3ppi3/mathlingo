// src/games/infiniteDeck/engine.ts
//
// Состояние забега в «Бесконечной колоде». Ход, выводящий сумму из коридора,
// не проходит — он отклоняется с объяснением, а не проигрывает забег: игрок
// решает головоломку, а не наказывается за пробу. Отмена хода есть по той же
// причине. Всё иммутабельно и без DOM.
import { type DeckLevel, type Plan, planFriendly } from './deck';

export interface DeckRun {
    /** Выбранный параметр x. */
    x: number;
    /** Индексы сыгранных карт, в порядке розыгрыша. */
    played: number[];
    status: 'playing' | 'finished';
}

export const createRun = (level: DeckLevel): DeckRun => ({
    x: level.xOptions[0],
    played: [],
    status: 'playing',
});

export const chooseX = (level: DeckLevel, run: DeckRun, x: number): DeckRun => {
    if (run.status !== 'playing' || run.played.length > 0) return run;
    return level.xOptions.includes(x) ? { ...run, x } : run;
};

export const planOf = (level: DeckLevel, run: DeckRun): Plan => planFriendly(level, run.x);

export const sumOf = (level: DeckLevel, run: DeckRun): number => {
    const plan = planOf(level, run);
    return run.played.reduce((acc, i) => acc + plan.values[i], 0);
};

export const isPlayed = (run: DeckRun, index: number): boolean => run.played.includes(index);

/** Куда уедет сумма, если сыграть эту карту. */
export const sumAfter = (level: DeckLevel, run: DeckRun, index: number): number =>
    sumOf(level, run) + planOf(level, run).values[index];

/** Разрешён ли ход: карта не сыграна и сумма останется в коридоре. */
export const canPlay = (level: DeckLevel, run: DeckRun, index: number): boolean => {
    if (run.status !== 'playing' || isPlayed(run, index)) return false;
    const next = sumAfter(level, run, index);
    return next >= level.corridorLo && next <= level.corridorHi;
};

export const play = (level: DeckLevel, run: DeckRun, index: number): DeckRun =>
    canPlay(level, run, index) ? { ...run, played: [...run.played, index] } : run;

/** Отмена последнего хода — головоломку нужно щупать, а не угадывать с первого раза. */
export const undo = (run: DeckRun): DeckRun =>
    run.status === 'playing' && run.played.length > 0
        ? { ...run, played: run.played.slice(0, -1) }
        : run;

export const finish = (run: DeckRun): DeckRun =>
    run.status === 'playing' ? { ...run, status: 'finished' } : run;

export const inTarget = (level: DeckLevel, run: DeckRun): boolean => {
    const sum = sumOf(level, run);
    return sum >= level.targetLo && sum <= level.targetHi;
};

/** Есть ли вообще ход, который не выведет из коридора. */
export const hasLegalMove = (level: DeckLevel, run: DeckRun): boolean =>
    planOf(level, run).values.some((_, i) => canPlay(level, run, i));

/**
 * Звёзды. Не попал в цель — ноль: набор, который не добит до цели, забег не
 * выигрывает. Попал — считаем гольф по числу карт при выбранном x.
 */
export const starsForRun = (level: DeckLevel, run: DeckRun): 0 | 1 | 2 | 3 => {
    if (run.status !== 'finished' || !inTarget(level, run)) return 0;
    const plan = planOf(level, run);
    const par = plan.par ?? level.par;
    const used = run.played.length;
    if (used <= par) return 3;
    return used === par + 1 ? 2 : 1;
};
