// src/games/growthGarden/engine.ts
//
// Машина состояний грядки. Чистая и иммутабельная: каждое действие возвращает
// НОВОЕ состояние, компонент только рисует.
//
// Заход из двух фаз: ставим удобрение каждому растению на конкретный день —
// потом одна прокрутка всех кривых сразу. Правки после прокрутки нет: смысл
// игры в предсказании, а «подвинуть ставку, когда всё видно» этот смысл
// уничтожает. «Ещё раз» существует ради трёх звёзд.
//
// Провала нет. Ставка мимо — это «мимо на два дня» и разбор, а не проигрыш.
import type { GardenLevel } from './levels';

export interface GardenRun {
    /** Ставка по каждому растению; null — ещё не поставлена. */
    bets: (number | null)[];
    status: 'betting' | 'revealed';
}

export const createRun = (level: GardenLevel): GardenRun => ({
    bets: level.plants.map(() => null),
    status: 'betting',
});

export const placeBet = (level: GardenLevel, run: GardenRun, index: number, day: number): GardenRun => {
    if (run.status !== 'betting') return run;
    if (index < 0 || index >= level.plants.length) return run;
    if (day < 1 || day > level.totalDays) return run;
    if (run.bets[index] === day) return run;

    const bets = [...run.bets];
    bets[index] = day;
    return { ...run, bets };
};

export const allBetsPlaced = (run: GardenRun): boolean => run.bets.every((bet) => bet !== null);

export const reveal = (run: GardenRun): GardenRun => {
    if (run.status !== 'betting' || !allBetsPlaced(run)) return run;
    return { ...run, status: 'revealed' };
};

/** Промах в днях по одному растению; null — ставки ещё нет. */
export const deviationFor = (level: GardenLevel, run: GardenRun, index: number): number | null => {
    const bet = run.bets[index];
    return bet === null ? null : Math.abs(bet - level.plants[index].bestDay);
};

/** Суммарный промах — метрика уровня, «меньше лучше». */
export const totalDeviation = (level: GardenLevel, run: GardenRun): number =>
    level.plants.reduce((sum, _, index) => sum + (deviationFor(level, run, index) ?? 0), 0);

/**
 * Звёзды: все ставки точно в день — три; суммарный промах не больше числа
 * растений (в среднем день на растение) — две; иначе одна.
 */
export const starsForRun = (level: GardenLevel, run: GardenRun): 0 | 1 | 2 | 3 => {
    if (run.status !== 'revealed') return 0;
    const total = totalDeviation(level, run);
    if (total === 0) return 3;
    return total <= level.plants.length ? 2 : 1;
};
