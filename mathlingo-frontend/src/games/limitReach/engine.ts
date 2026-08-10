// src/games/limitReach/engine.ts
//
// Состояние захода в «Дотянется ли». Выбор делается один раз и вслепую к
// исходу — потом запускается прогон, и он же служит разбором. Никакой
// случайности: число шагов до цели считается формулой, а не выпадает.
import { rankOf, type ReachLevel } from './generator';

export interface ReachRun {
    /** Индекс выбранного генератора; null — ещё не выбран. */
    picked: number | null;
    status: 'choosing' | 'running' | 'done';
    /** Сколько шагов уже проиграно в разборе. */
    shown: number;
}

export const createRun = (): ReachRun => ({ picked: null, status: 'choosing', shown: 0 });

export const pick = (level: ReachLevel, run: ReachRun, index: number): ReachRun => {
    if (run.status !== 'choosing') return run;
    if (index < 0 || index >= level.options.length) return run;
    return { ...run, picked: index };
};

export const launch = (run: ReachRun): ReachRun =>
    run.status === 'choosing' && run.picked !== null
        ? { ...run, status: 'running', shown: 0 }
        : run;

/** Сколько шагов показывать в разборе: до цели, но не бесконечно. */
export const stepsToShow = (level: ReachLevel, run: ReachRun): number => {
    if (run.picked === null) return 0;
    return level.options[run.picked].steps ?? 12;
};

export const advance = (level: ReachLevel, run: ReachRun): ReachRun => {
    if (run.status !== 'running') return run;
    const total = stepsToShow(level, run);
    const shown = Math.min(total, run.shown + 1);
    return shown >= total ? { ...run, shown, status: 'done' } : { ...run, shown };
};

export const skip = (level: ReachLevel, run: ReachRun): ReachRun =>
    run.status === 'running' ? { ...run, shown: stepsToShow(level, run), status: 'done' } : run;

/**
 * Звёзды по месту среди дотянувшихся: лучший — три, второй — две, прочие
 * дотянувшиеся — одна. Не дотянулся вовсе — ноль: цель не взята.
 */
export const starsForRun = (level: ReachLevel, run: ReachRun): 0 | 1 | 2 | 3 => {
    if (run.status !== 'done' || run.picked === null) return 0;
    const rank = rankOf(level, run.picked);
    if (rank === null) return 0;
    if (rank === 0) return 3;
    return rank === 1 ? 2 : 1;
};
