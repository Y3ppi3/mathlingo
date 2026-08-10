// src/games/rainBracket/engine.ts
//
// Машина состояний сезона. Чистая и иммутабельная: каждое действие возвращает
// НОВОЕ состояние, компонент только рисует.
//
// Заход из двух фаз: расставляем границы (и, если есть, дополнительные замеры)
// — потом одна прокрутка сезона. Правок после прокрутки нет: иначе истинное
// число осадков стало бы видно, и вилку можно было бы подогнать под ответ.
//
// Провала нет. Негарантированная вилка — это разбор «дождь вышел за границу
// вот здесь», а не проигрыш.
import {
    pieceWidth, tightestHigh, tightestLow,
    type Piece, type Season,
} from './season';

export interface SegmentPick {
    /** Поставлен ли дополнительный замер посередине участка. */
    split: boolean;
    /** Нижние границы кусков: [0] — участок целиком либо его первая половина. */
    low: [number, number];
    /** Верхние границы кусков — в том же порядке. */
    high: [number, number];
}

export interface BracketRun {
    picks: SegmentPick[];
    status: 'planning' | 'revealed';
}

export interface Violation {
    segment: number;
    from: number;
    to: number;
    kind: 'low' | 'high';
    /** Что выбрал игрок. */
    chosen: number;
    /** Какой была интенсивность на самом деле в худший момент. */
    actual: number;
}

/** Во сколько раз шире par ещё считается хорошей вилкой. */
export const SLACK_RATIO = 1.5;

const EPS = 1e-9;

/** Куски участка при текущем состоянии: либо он целиком, либо две половины. */
export const piecesOf = (season: Season, run: BracketRun, index: number): Piece[] => {
    const segment = season.segments[index];
    return run.picks[index].split ? [segment.halves[0], segment.halves[1]] : [segment.whole];
};

export const createRun = (season: Season): BracketRun => ({
    // Стартуем с самой широкой, но заведомо гарантированной вилки: «дождя может
    // не быть вовсе, а может быть по верхнюю отметку». Сузить её — работа игрока.
    picks: season.segments.map(() => ({
        split: false,
        low: [0, 0] as [number, number],
        high: [season.ceiling, season.ceiling] as [number, number],
    })),
    status: 'planning',
});

/** Наибольший вариант, не превосходящий value (для нижней границы). */
const optionAtMost = (piece: Piece, value: number): number => {
    let best = piece.options[0];
    for (const option of piece.options) {
        if (option <= value && option > best) best = option;
    }
    return best;
};

/** Наименьший вариант, не меньший value (для верхней границы). */
const optionAtLeast = (piece: Piece, value: number): number => {
    let best = piece.options[piece.options.length - 1];
    for (const option of piece.options) {
        if (option >= value && option < best) best = option;
    }
    return best;
};

export const usedExtras = (run: BracketRun): number =>
    run.picks.reduce((count, pick) => count + (pick.split ? 1 : 0), 0);

/**
 * Поставить или снять дополнительный замер. Границы переносятся «не туже, чем
 * были»: замер не может случайно сделать вилку негарантированной.
 */
export const toggleSplit = (season: Season, run: BracketRun, index: number): BracketRun => {
    if (run.status !== 'planning') return run;
    if (index < 0 || index >= season.segments.length) return run;

    const pick = run.picks[index];
    const segment = season.segments[index];
    const picks = [...run.picks];

    if (pick.split) {
        const low = Math.min(pick.low[0], pick.low[1]);
        const high = Math.max(pick.high[0], pick.high[1]);
        picks[index] = {
            split: false,
            low: [optionAtMost(segment.whole, low), 0],
            high: [optionAtLeast(segment.whole, high), season.ceiling],
        };
        return { ...run, picks };
    }

    if (usedExtras(run) >= season.extras) return run;
    picks[index] = {
        split: true,
        low: [optionAtMost(segment.halves[0], pick.low[0]), optionAtMost(segment.halves[1], pick.low[0])],
        high: [optionAtLeast(segment.halves[0], pick.high[0]), optionAtLeast(segment.halves[1], pick.high[0])],
    };
    return { ...run, picks };
};

/**
 * Сдвинуть границу куска на delta позиций по списку вариантов. Нижняя граница
 * никогда не перепрыгивает верхнюю — перевёрнутая вилка не имеет смысла.
 */
export const stepBound = (
    season: Season, run: BracketRun,
    index: number, half: number, bound: 'low' | 'high', delta: number,
): BracketRun => {
    if (run.status !== 'planning') return run;
    if (index < 0 || index >= season.segments.length) return run;

    const pieces = piecesOf(season, run, index);
    if (half < 0 || half >= pieces.length) return run;

    const piece = pieces[half];
    const pick = run.picks[index];
    const current = bound === 'low' ? pick.low[half] : pick.high[half];
    const at = piece.options.indexOf(current);
    if (at < 0) return run;

    const next = piece.options[Math.min(piece.options.length - 1, Math.max(0, at + delta))];
    if (next === current) return run;
    if (bound === 'low' && next > pick.high[half]) return run;
    if (bound === 'high' && next < pick.low[half]) return run;

    const picks = [...run.picks];
    const low: [number, number] = [...pick.low];
    const high: [number, number] = [...pick.high];
    if (bound === 'low') low[half] = next;
    else high[half] = next;
    picks[index] = { ...pick, low, high };
    return { ...run, picks };
};

/** Вилка целиком: обе суммы Римана и расстояние между ними. */
export const bracket = (season: Season, run: BracketRun): { low: number; high: number; width: number } => {
    let low = 0;
    let high = 0;
    season.segments.forEach((_, index) => {
        piecesOf(season, run, index).forEach((piece, half) => {
            const span = piece.to - piece.from;
            low += run.picks[index].low[half] * span;
            high += run.picks[index].high[half] * span;
        });
    });
    return { low, high, width: high - low };
};

/**
 * Где вилка не гарантирована. Проверка не смотрит на итоговое число осадков:
 * граница обязана накрывать участок в КАЖДЫЙ момент, иначе она ничего не обещает.
 */
export const violations = (season: Season, run: BracketRun): Violation[] => {
    const found: Violation[] = [];
    season.segments.forEach((_, index) => {
        piecesOf(season, run, index).forEach((piece, half) => {
            const low = run.picks[index].low[half];
            const high = run.picks[index].high[half];
            if (low > piece.trueLo) {
                found.push({
                    segment: index, from: piece.from, to: piece.to,
                    kind: 'low', chosen: low, actual: piece.trueLo,
                });
            }
            if (high < piece.trueHi) {
                found.push({
                    segment: index, from: piece.from, to: piece.to,
                    kind: 'high', chosen: high, actual: piece.trueHi,
                });
            }
        });
    });
    return found;
};

export const isGuaranteed = (season: Season, run: BracketRun): boolean =>
    violations(season, run).length === 0;

export const reveal = (run: BracketRun): BracketRun =>
    (run.status === 'planning' ? { ...run, status: 'revealed' } : run);

/** Сколько кусков ещё можно сузить, не потеряв гарантию. */
export const looseness = (season: Season, run: BracketRun): number => {
    let count = 0;
    season.segments.forEach((_, index) => {
        piecesOf(season, run, index).forEach((piece, half) => {
            if (run.picks[index].low[half] !== tightestLow(piece)) count += 1;
            if (run.picks[index].high[half] !== tightestHigh(piece)) count += 1;
        });
    });
    return count;
};

/** Ширина, которую дают самые тесные границы при текущей расстановке замеров. */
export const bestWidthForLayout = (season: Season, run: BracketRun): number => {
    let width = 0;
    season.segments.forEach((_, index) => {
        piecesOf(season, run, index).forEach((piece) => {
            width += pieceWidth(piece, tightestLow(piece), tightestHigh(piece));
        });
    });
    return width;
};

/**
 * Звёзды. Негарантированная вилка не приносит ни одной: она ничего не обещает,
 * даже если случайно накрыла истину.
 */
export const starsForRun = (season: Season, run: BracketRun): 0 | 1 | 2 | 3 => {
    if (run.status !== 'revealed') return 0;
    if (!isGuaranteed(season, run)) return 0;
    const { width } = bracket(season, run);
    if (width <= season.par + EPS) return 3;
    if (width <= season.par * SLACK_RATIO + EPS) return 2;
    return 1;
};
