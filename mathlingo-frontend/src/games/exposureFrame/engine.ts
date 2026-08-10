// src/games/exposureFrame/engine.ts
//
// Состояние захода в «Выдержке»: два края затвора и снятый кадр. Всё
// иммутабельно и без DOM — правила проверяются тестами, а не глазами.
import {
    type Frame, type Window,
    exposure2, inBand, windowLength,
} from './frame';

export interface FrameRun {
    open: number;
    close: number;
    status: 'aiming' | 'shot';
}

/** Свежий заход: затвор закрыт в самом начале — экспозиция ноль. */
export const createRun = (): FrameRun => ({ open: 0, close: 0, status: 'aiming' });

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/**
 * Двигаем момент открытия. Закрытие не может оказаться раньше открытия,
 * поэтому уезжает вместе с ним — окно схлопывается, а не выворачивается.
 */
export const moveOpen = (frame: Frame, run: FrameRun, to: number): FrameRun => {
    if (run.status !== 'aiming') return run;
    const open = clamp(Math.round(to), 0, frame.minutes);
    return { ...run, open, close: Math.max(open, run.close) };
};

/** Двигаем момент закрытия, не давая ему уйти левее открытия. */
export const moveClose = (frame: Frame, run: FrameRun, to: number): FrameRun => {
    if (run.status !== 'aiming') return run;
    const close = clamp(Math.round(to), run.open, frame.minutes);
    return { ...run, close };
};

export const windowOf = (run: FrameRun): Window => ({ open: run.open, close: run.close });

/** Экспозиция текущего окна в удвоенных единицах. */
export const currentExposure2 = (frame: Frame, run: FrameRun): number =>
    exposure2(frame.brightness, run.open, run.close);

export const shoot = (run: FrameRun): FrameRun =>
    run.status === 'aiming' ? { ...run, status: 'shot' } : run;

export const isInBand = (frame: Frame, run: FrameRun): boolean =>
    inBand(frame, windowOf(run));

/**
 * Звёзды. Не попал в диапазон — 0★: кадр испорчен, и «зато быстро» тут не
 * утешение. Попал — считаем гольф по длине выдержки.
 */
export const starsForRun = (frame: Frame, run: FrameRun): 0 | 1 | 2 | 3 => {
    if (run.status !== 'shot') return 0;
    if (!isInBand(frame, run)) return 0;
    const length = windowLength(windowOf(run));
    if (length === frame.par) return 3;
    return length === frame.par + 1 ? 2 : 1;
};
