// src/games/integratorShield/engine.ts
//
// Машина состояний волны. Чистая и иммутабельная: каждое действие возвращает
// НОВОЕ состояние, компонент только рисует.
//
// Скрытого в волне ничего нет, поэтому накопление показывается по ходу
// раскладки — прятать его было бы враньём: игрок и так может сложить плитки
// глазами. «Пустить волну» не открывает неизвестное, а фиксирует результат.
//
// Провала нет. Пробой — это разбор «на 6-й минуте не хватило трёх», а не
// проигрыш: раскладка остаётся на экране, и «Ещё раз» рядом.
import { simulate, type Wave, type WaveOutcome } from './wave';

export interface ShieldRun {
    /** Сколько плиток стоит в каждой минуте; индекс 0 — первая минута. */
    tiles: number[];
    status: 'planning' | 'revealed';
}

/** Насколько можно превысить оптимум и всё ещё получить две звезды. */
export const SLACK_TILES = 2;

export const createRun = (wave: Wave): ShieldRun => ({
    tiles: new Array<number>(wave.minutes).fill(0),
    status: 'planning',
});

export const tilesUsed = (run: ShieldRun): number =>
    run.tiles.reduce((sum, value) => sum + value, 0);

export const tilesLeft = (wave: Wave, run: ShieldRun): number => wave.budget - tilesUsed(run);

/**
 * Поставить в минуту ровно count плиток. Больше выданного запаса и больше
 * вместимости минуты не примем — молча, без ругани.
 */
export const setTiles = (wave: Wave, run: ShieldRun, minute: number, count: number): ShieldRun => {
    if (run.status !== 'planning') return run;
    if (minute < 1 || minute > wave.minutes) return run;
    if (count < 0 || count > wave.perMinute) return run;

    const current = run.tiles[minute - 1];
    if (current === count) return run;
    if (count > current && tilesUsed(run) + (count - current) > wave.budget) return run;

    const tiles = [...run.tiles];
    tiles[minute - 1] = count;
    return { ...run, tiles };
};

/** Клик по клетке: если она уже последняя занятая — снимаем её, иначе добираем до неё. */
export const toggleCell = (wave: Wave, run: ShieldRun, minute: number, level: number): ShieldRun => {
    if (minute < 1 || minute > wave.minutes) return run;
    const current = run.tiles[minute - 1];
    return setTiles(wave, run, minute, current === level ? level - 1 : level);
};

export const outcomeOf = (wave: Wave, run: ShieldRun): WaveOutcome => simulate(wave, run.tiles);

export const reveal = (run: ShieldRun): ShieldRun =>
    (run.status === 'planning' ? { ...run, status: 'revealed' } : run);

/** Докуда волна доходит без пробоя — для анимации прокрутки. */
export const survivedUntil = (wave: Wave, run: ShieldRun): number => {
    const { breaches } = outcomeOf(wave, run);
    return breaches.length === 0 ? wave.minutes : breaches[0].minute;
};

/**
 * Звёзды. Пробой не приносит ни одной: волна не отбита, и считать экономию
 * плиток было бы не о чем.
 */
export const starsForRun = (wave: Wave, run: ShieldRun): 0 | 1 | 2 | 3 => {
    if (run.status !== 'revealed') return 0;
    const outcome = outcomeOf(wave, run);
    if (outcome.leak > 0) return 0;
    if (outcome.used <= wave.par) return 3;
    return outcome.used <= wave.par + SLACK_TILES ? 2 : 1;
};
