// src/games/infiniteDescent/series.ts
//
// Ядро игры «Бесконечный спуск» (роадмап series/infinite-descent, без кубика).
//
// Роадмап строил спуск как риск-петлю: шанс сорваться растёт с этажом, исход
// решает бросок. Это выброшено — при таком устройстве верный математический
// вывод может проиграть, а неверный выиграть, и звёзды становятся необъяснимы
// (см. раздел 6.1 роадмапа). Вместо вероятности — ЖЁСТКИЙ ИЗВЕСТНЫЙ ПРЕДЕЛ:
// верёвка держит вес L, добыча накапливается частичными суммами ряда, и
// верёвка рвётся ровно тогда, когда S_n > L. Риск стал вычислимым, а решение
// «спускаться или уходить» — выводом про ХВОСТ ряда:
//   · геометрический хвост оценивается сверху (a_{n+1}/(1−r)) — можно считать;
//   · гармонический не оценивается ничем — рано или поздно порвёт.
// Это ровно тот урок, ради которого писался тир 2 роадмапа: «члены → 0» не
// значит «ряд сходится».
//
// Арифметика двойной точности, но результат от неё не зависит: buildDescent не
// соберёт уровень, где хоть одна частичная сумма подходит к L ближе, чем на
// SAFE_MARGIN. Поэтому «сумма перешла предел» — вопрос, на который float
// отвечает так же, как точная дробь.
//
// Никаких импортов React/DOM.

export type SeriesKind = 'geometric' | 'harmonic' | 'power' | 'alternating';

export interface SeriesSpec {
    kind: SeriesKind;
    /** Множитель перед членом (первый член геометрического ряда). */
    scale: number;
    /** Знаменатель прогрессии — только для 'geometric'. */
    ratio?: number;
    /** Показатель степени — только для 'power' (p > 0). */
    power?: number;
    /** Базовое поведение знакочередующегося: 1/n или 1/nᵖ. */
    alternatingPower?: number;
}

/** Сколько этажей вообще есть в шахте. */
export const MAX_FLOORS = 14;

/** Запас, на который частичная сумма обязана отстоять от предела. */
export const SAFE_MARGIN = 1e-6;

/** Горизонт «навсегда» для проверки уровней, где обрыва в шахте нет. */
const HORIZON = 20000;

/** Член ряда на этаже n (нумерация с 1). */
export const termOf = (spec: SeriesSpec, n: number): number => {
    if (n < 1) throw new RangeError('Этажи нумеруются с первого');
    switch (spec.kind) {
        case 'geometric':
            return spec.scale * Math.pow(spec.ratio ?? 0, n - 1);
        case 'harmonic':
            return spec.scale / n;
        case 'power':
            return spec.scale / Math.pow(n, spec.power ?? 2);
        case 'alternating': {
            const magnitude = spec.scale / Math.pow(n, spec.alternatingPower ?? 1);
            return n % 2 === 1 ? magnitude : -magnitude;
        }
    }
};

/** Частичные суммы S_1…S_count. */
export const partialSums = (spec: SeriesSpec, count: number): number[] => {
    const out: number[] = [];
    let sum = 0;
    for (let n = 1; n <= count; n++) {
        sum += termOf(spec, n);
        out.push(sum);
    }
    return out;
};

/**
 * Оценка сверху на всё, что ряд ещё может добавить после этажа N.
 * Infinity означает «ничем не ограничен» — ровно случай гармонического ряда,
 * из-за которого спускаться до дна нельзя ни при каком пределе.
 */
export const tailBound = (spec: SeriesSpec, afterFloor: number): number => {
    const next = afterFloor + 1;
    switch (spec.kind) {
        case 'geometric': {
            const r = spec.ratio ?? 0;
            if (Math.abs(r) >= 1) return Infinity;
            return Math.abs(termOf(spec, next)) / (1 - Math.abs(r));
        }
        case 'harmonic':
            return Infinity;
        case 'power': {
            const p = spec.power ?? 2;
            if (p <= 1) return Infinity;
            return spec.scale / ((p - 1) * Math.pow(afterFloor, p - 1));
        }
        case 'alternating':
            // Знакочередующийся с убывающими членами: остаток не больше
            // первого отброшенного члена (признак Лейбница).
            return Math.abs(termOf(spec, next));
    }
};

export interface DescentSpec {
    level_id: string;
    title: string;
    tier: 1 | 2 | 3 | 4;
    story: string;
    series: SeriesSpec;
    /** Сколько выдержит верёвка. */
    limit: number;
}

export interface Descent extends DescentSpec {
    /** Члены на этажах 1…MAX_FLOORS. */
    terms: number[];
    /** Частичные суммы на тех же этажах. */
    sums: number[];
    /** Самый глубокий этаж, на котором верёвка ещё цела. */
    safeDepth: number;
    /** Рвётся ли верёвка внутри шахты (иначе ряд безопасен навсегда). */
    breaks: boolean;
}

/** Печать члена ряда: дроби там, где они читаются, иначе три знака. */
export const termLabel = (spec: SeriesSpec, n: number): string => {
    const sign = termOf(spec, n) < 0 ? '−' : '';
    switch (spec.kind) {
        // Знаменатель 1 печатаем как целое: «1/1» на первом этаже выглядит как
        // опечатка и мешает прочитать закономерность ряда.
        case 'harmonic':
            return n === 1 ? String(spec.scale) : `${spec.scale === 1 ? '1' : spec.scale}/${n}`;
        case 'power': {
            const den = Math.pow(n, spec.power ?? 2);
            return den === 1 ? String(spec.scale) : `${spec.scale === 1 ? '1' : spec.scale}/${den}`;
        }
        case 'alternating': {
            const den = Math.pow(n, spec.alternatingPower ?? 1);
            const body = spec.scale === 1 ? `1/${den}` : `${spec.scale}/${den}`;
            return den === 1 ? `${sign}${spec.scale}` : `${sign}${body}`;
        }
        case 'geometric':
            return formatAmount(termOf(spec, n));
    }
};

/** Печать веса: три знака после запятой, запятая как разделитель. */
export const formatAmount = (x: number): string =>
    (Math.round(x * 1000) / 1000).toFixed(3).replace('.', ',');

/**
 * Собирает уровень и проверяет его честность. Падает громко: уровень, где
 * сумма подходит к пределу вплотную, зависел бы от последнего бита float, а
 * уровень «безопасен навсегда» без доказательства просто врал бы игроку.
 */
export const buildDescent = (spec: DescentSpec): Descent => {
    if (!(spec.limit > 0)) {
        throw new Error(`Уровень ${spec.level_id}: предел прочности должен быть положительным`);
    }

    const terms: number[] = [];
    const sums: number[] = [];
    let running = 0;
    for (let n = 1; n <= MAX_FLOORS; n++) {
        const t = termOf(spec.series, n);
        if (!Number.isFinite(t)) {
            throw new Error(`Уровень ${spec.level_id}: член ряда на этаже ${n} не является числом`);
        }
        terms.push(t);
        running += t;
        sums.push(running);
    }

    // Ни одна сумма не должна лежать на границе: иначе «перешла или нет»
    // становится вопросом точности, а не математики.
    sums.forEach((s, i) => {
        if (Math.abs(s - spec.limit) < SAFE_MARGIN) {
            throw new Error(
                `Уровень ${spec.level_id}: сумма на этаже ${i + 1} вплотную к пределу (${s})`,
            );
        }
    });

    const firstBreak = sums.findIndex((s) => s > spec.limit);
    const breaks = firstBreak !== -1;
    const safeDepth = breaks ? firstBreak : MAX_FLOORS;

    if (safeDepth < 1) {
        throw new Error(`Уровень ${spec.level_id}: верёвка рвётся уже на первом этаже`);
    }

    // Если внутри шахты обрыва нет, «до самого дна безопасно» надо доказать, а
    // не понадеяться: считаем максимум суммы на длинном горизонте и прибавляем
    // оценку хвоста. Для гармонического ряда хвост бесконечен, и такой уровень
    // собраться не сможет.
    if (!breaks) {
        const long = partialSums(spec.series, HORIZON);
        const worst = Math.max(...long);
        const bound = worst + tailBound(spec.series, HORIZON);
        if (!(bound <= spec.limit - SAFE_MARGIN)) {
            throw new Error(
                `Уровень ${spec.level_id}: обрыва в шахте нет, но безопасность навсегда не доказана `
                + `(оценка сверху ${bound}, предел ${spec.limit})`,
            );
        }
    }

    return { ...spec, terms, sums, safeDepth, breaks };
};
