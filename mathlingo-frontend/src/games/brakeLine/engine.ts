// src/games/brakeLine/engine.ts
//
// Состояние заезда в «Тормози по касательной». План скоростей редактируется
// целиком до заезда — это планирование, а не реакция; поэтому и правки, и
// сброс доступны в любой момент до старта. Всё иммутабельно и без DOM.
import { planProblems, scoreOf, type Track } from './track';

export interface BrakeRun {
    /** Скорость на каждом участке. */
    plan: number[];
    status: 'planning' | 'raced';
}

/** Старт: едем на минимальной разрешённой скорости — безопасно, но медленно. */
export const createRun = (track: Track): BrakeRun => ({
    plan: new Array<number>(track.segments).fill(1),
    status: 'planning',
});

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/**
 * Меняем скорость на участке. Ограничиваем только «физикой самой цифры»
 * (не ниже 1, не выше предела участка): нарушения разгона и торможения
 * оставляем видимыми, потому что именно они и есть содержание задачи.
 */
export const setSpeed = (track: Track, run: BrakeRun, segment: number, value: number): BrakeRun => {
    if (run.status !== 'planning') return run;
    if (segment < 0 || segment >= track.segments) return run;
    const plan = [...run.plan];
    plan[segment] = clamp(Math.round(value), 1, track.limits[segment]);
    return { ...run, plan };
};

export const nudge = (track: Track, run: BrakeRun, segment: number, delta: number): BrakeRun =>
    setSpeed(track, run, segment, run.plan[segment] + delta);

export const race = (run: BrakeRun): BrakeRun =>
    run.status === 'planning' ? { ...run, status: 'raced' } : run;

export const problemsOf = (track: Track, run: BrakeRun) => planProblems(track, run.plan);

export const isClean = (track: Track, run: BrakeRun): boolean =>
    problemsOf(track, run).length === 0;

export const scoreForRun = (run: BrakeRun): number => scoreOf(run.plan);

/**
 * Скорость на участке в реальном заезде: если план нарушал разгон или
 * торможение, машина физически не смогла бы его выполнить. Показываем, что
 * получилось бы на самом деле, — для разбора.
 */
export const actualSpeeds = (track: Track, run: BrakeRun): number[] => {
    const out: number[] = [];
    let prev = track.startSpeed;
    for (let i = 0; i < track.segments; i++) {
        const wanted = run.plan[i];
        const v = clamp(wanted, prev - track.brakeDown, prev + track.accelUp);
        out.push(Math.max(1, v));
        prev = Math.max(1, v);
    }
    return out;
};

/**
 * Звёзды. Нарушил правила — ноль: вылет с трассы или невыполнимый план.
 * Чисто проехал — считаем гольф по сумме скоростей.
 */
export const starsForRun = (track: Track, run: BrakeRun): 0 | 1 | 2 | 3 => {
    if (run.status !== 'raced' || !isClean(track, run)) return 0;
    const score = scoreForRun(run);
    if (score >= track.par) return 3;
    return score >= track.par - 2 ? 2 : 1;
};
