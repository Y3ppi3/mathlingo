// src/games/explorers.ts
//
// Математика двух исследований перед практикой: подход к точке слева и справа и
// частичные суммы двух рядов. Ничего не оценивает и никуда не записывает.
// Примеры здесь свои: их нет ни в зачётных заданиях пилота, ни в раундах игр.

export type Side = 'left' | 'right';

export interface LimitCase {
    id: 'removable' | 'jump';
    tab: string;
    formula: string;
    f: (x: number) => number;
    /** Куда подходят значения слева и справа. */
    limits: Record<Side, number>;
    /** Значение в самой точке; null — функция там не определена. */
    atPoint: number | null;
}

export const APPROACH_POINT = 1;
/** Расстояния до точки: 1, 1/2, 1/4, … */
export const APPROACH_STEPS = 7;
/** Столько шагов с каждой стороны нужно, чтобы показать вывод. */
export const STEPS_TO_CONCLUDE = 3;

export const LIMIT_CASES: LimitCase[] = [
    {
        id: 'removable',
        tab: 'Функция A',
        formula: 'f(x) = (x² − 1) / (x − 1)',
        f: (x) => (x * x - 1) / (x - 1),
        limits: { left: 2, right: 2 },
        atPoint: null,
    },
    {
        id: 'jump',
        tab: 'Функция B',
        formula: 'g(x) = x при x < 1;  x + 2 при x ≥ 1',
        f: (x) => (x < 1 ? x : x + 2),
        limits: { left: 1, right: 3 },
        atPoint: 3,
    },
];

export const approachX = (side: Side, step: number): number =>
    APPROACH_POINT + (side === 'left' ? -1 : 1) / 2 ** step;

export interface SeriesCase {
    id: 'A' | 'B';
    formula: string;
    term: (n: number) => number;
}

export const SERIES_CASES: [SeriesCase, SeriesCase] = [
    { id: 'A', formula: 'Σ 1/(n + 1)', term: (n) => 1 / (n + 1) },
    { id: 'B', formula: 'Σ 1/((n + 1)(n + 2))', term: (n) => 1 / ((n + 1) * (n + 2)) },
];

export const MAX_TERMS = 1000;
/**
 * Общая постоянная шкала сумм — и для столбиков исследования, и для сосуда в
 * раундах «Наполнения»: сумма A при MAX_TERMS — около 6,5, ряды из заданий игры
 * после восьми членов — не больше 6,2.
 */
export const SUM_SCALE = 7;
/** Сколько последних частичных сумм показывает таблица. */
export const LAST_SUMS = 4;
/** Столько членов нужно открыть, чтобы показать вывод. */
export const TERMS_TO_CONCLUDE = 5;

export const partialSum = (series: SeriesCase, count: number): number => {
    let sum = 0;
    for (let n = 1; n <= count; n++) sum += series.term(n);
    return sum;
};

export const formatNumber = (value: number, digits = 4): string =>
    value.toLocaleString('ru-RU', { maximumFractionDigits: digits });

/** Вывод появляется под кнопками — подвинуть к нему, если он не виден (с учётом прилипшей кнопки). */
export const reveal = (element: HTMLElement | null) => element?.scrollIntoView?.({ block: 'nearest' });
