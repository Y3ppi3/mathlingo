// src/games/tangentBeat/engine.ts
//
// Состояние захода в «Тангенсе на бите». Чарт размечается целиком до запуска,
// метроном только проигрывает разметку — поэтому здесь нет ни таймингов, ни
// окон попадания: попадание определяется совпадением ответа с наклоном, а не
// скоростью руки. Всё иммутабельно и без DOM.
import { starsForHits, type Chart, type Lane } from './chart';

export interface BeatRun {
    /** Ответ на каждый бит; null — ещё не размечен. */
    marks: Array<Lane | null>;
    /** Сколько битов уже проиграно метрономом. */
    played: number;
    status: 'marking' | 'playing' | 'done';
}

export const createRun = (chart: Chart): BeatRun => ({
    marks: new Array<Lane | null>(chart.beats.length).fill(null),
    played: 0,
    status: 'marking',
});

export const mark = (chart: Chart, run: BeatRun, beat: number, lane: Lane): BeatRun => {
    if (run.status !== 'marking') return run;
    if (beat < 0 || beat >= chart.beats.length) return run;
    const marks = [...run.marks];
    marks[beat] = lane;
    return { ...run, marks };
};

export const isComplete = (run: BeatRun): boolean => run.marks.every((m) => m !== null);

export const start = (run: BeatRun): BeatRun =>
    run.status === 'marking' && isComplete(run) ? { ...run, status: 'playing', played: 0 } : run;

export const advance = (chart: Chart, run: BeatRun): BeatRun => {
    if (run.status !== 'playing') return run;
    const played = Math.min(chart.beats.length, run.played + 1);
    return played >= chart.beats.length
        ? { ...run, played, status: 'done' }
        : { ...run, played };
};

export const skip = (chart: Chart, run: BeatRun): BeatRun =>
    run.status === 'playing' ? { ...run, played: chart.beats.length, status: 'done' } : run;

/** Верен ли ответ на бит. */
export const isHit = (chart: Chart, run: BeatRun, beat: number): boolean =>
    run.marks[beat] === chart.answers[beat];

export const hitsOf = (chart: Chart, run: BeatRun): number =>
    chart.answers.reduce((acc, _, i) => acc + (isHit(chart, run, i) ? 1 : 0), 0);

/** Промежуток между битами в миллисекундах. */
export const beatIntervalMs = (chart: Chart): number => Math.round(60000 / chart.bpm);

export const starsForRun = (chart: Chart, run: BeatRun): 0 | 1 | 2 | 3 =>
    run.status !== 'done' ? 0 : starsForHits(hitsOf(chart, run), chart.beats.length);
