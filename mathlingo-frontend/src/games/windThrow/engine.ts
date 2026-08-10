// src/games/windThrow/engine.ts
//
// Состояние броска в «Метании по ветру». Бросок делается один раз и вслепую к
// исходу: снос считается после, и он же служит разбором. Никакой пристрелки —
// повторить можно, но каждая попытка это отдельный осознанный выбор.
import { drift2, missOf, starsForMiss, type Shot, type WindLevel } from './wind';

export interface ThrowRun {
    strength: number;
    launch: number;
    status: 'aiming' | 'thrown';
}

export const createRun = (): ThrowRun => ({ strength: 0, launch: 0, status: 'aiming' });

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Последняя минута, с которой такой бросок ещё помещается в прогноз. */
export const latestLaunch = (level: WindLevel, strength: number): number =>
    level.minutes - level.strengths[strength].duration;

export const setStrength = (level: WindLevel, run: ThrowRun, strength: number): ThrowRun => {
    if (run.status !== 'aiming') return run;
    if (strength < 0 || strength >= level.strengths.length) return run;
    // Более сильный бросок длиннее — момент может перестать помещаться.
    return { ...run, strength, launch: clamp(run.launch, 0, latestLaunch(level, strength)) };
};

export const setLaunch = (level: WindLevel, run: ThrowRun, launch: number): ThrowRun =>
    run.status !== 'aiming'
        ? run
        : { ...run, launch: clamp(Math.round(launch), 0, latestLaunch(level, run.strength)) };

export const windowOf = (level: WindLevel, run: ThrowRun): { from: number; to: number } => ({
    from: run.launch,
    to: run.launch + level.strengths[run.strength].duration,
});

export const currentDrift2 = (level: WindLevel, run: ThrowRun): number => {
    const { from, to } = windowOf(level, run);
    return drift2(level.wind, from, to);
};

export const shotOf = (level: WindLevel, run: ThrowRun): Shot => ({
    strength: run.strength,
    launch: run.launch,
    drift2: currentDrift2(level, run),
});

export const throwIt = (run: ThrowRun): ThrowRun =>
    run.status === 'aiming' ? { ...run, status: 'thrown' } : run;

export const missForRun = (level: WindLevel, run: ThrowRun): number =>
    missOf(level, shotOf(level, run));

export const starsForRun = (level: WindLevel, run: ThrowRun): 0 | 1 | 2 | 3 =>
    run.status !== 'thrown' ? 0 : starsForMiss(missForRun(level, run));
