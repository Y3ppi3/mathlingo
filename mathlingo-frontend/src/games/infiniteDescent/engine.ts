// src/games/infiniteDescent/engine.ts
//
// Состояние забега в «Бесконечном спуске». Никакой случайности: обрыв — это
// строгое неравенство S_n > L, и он полностью предсказуем тем, кто умеет
// оценить хвост ряда. Всё иммутабельно и без DOM.
import { MAX_FLOORS, type Descent } from './series';

export interface DescentRun {
    /** Текущий этаж; 0 — ещё на поверхности. */
    floor: number;
    status: 'descending' | 'evacuated' | 'snapped';
}

export const createRun = (): DescentRun => ({ floor: 0, status: 'descending' });

/** Вес добычи на текущем этаже. */
export const loadOf = (descent: Descent, run: DescentRun): number =>
    run.floor === 0 ? 0 : descent.sums[run.floor - 1];

/**
 * Спуск на этаж ниже. Если новая сумма перешла предел — верёвка рвётся прямо
 * здесь: игрок видит и этаж, и вес, на котором она не выдержала.
 */
export const descend = (descent: Descent, run: DescentRun): DescentRun => {
    if (run.status !== 'descending' || run.floor >= MAX_FLOORS) return run;
    const floor = run.floor + 1;
    const snapped = descent.sums[floor - 1] > descent.limit;
    return { floor, status: snapped ? 'snapped' : 'descending' };
};

/** Уйти с добычей. После эвакуации забег закончен. */
export const evacuate = (run: DescentRun): DescentRun =>
    run.status === 'descending' ? { ...run, status: 'evacuated' } : run;

export const canDescend = (run: DescentRun): boolean =>
    run.status === 'descending' && run.floor < MAX_FLOORS;

/**
 * Звёзды. Оборвалась верёвка — ноль: добыча осталась внизу, и «зато глубоко»
 * тут не утешение. Ушёл с добычей — считаем, насколько точно угадана глубина.
 */
export const starsForRun = (descent: Descent, run: DescentRun): 0 | 1 | 2 | 3 => {
    if (run.status !== 'evacuated' || run.floor === 0) return 0;
    if (run.floor === descent.safeDepth) return 3;
    if (run.floor === descent.safeDepth - 1) return 2;
    return 1;
};
