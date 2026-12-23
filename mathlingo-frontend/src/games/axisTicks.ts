// src/games/axisTicks.ts
//
// Короткие подписи делений графика. Точность берётся из ширины видимого
// диапазона: при сильном приближении соседние деления остаются различимыми,
// а «−0.4032046831162817» на оси не появляется. Значения для расчётов не
// округляются — это только подпись.
export const formatTick = (value: number, span: number): string => {
    if (!Number.isFinite(value)) return '';
    if (Math.abs(value) >= 100_000) return value.toExponential(1);
    // Пять делений на диапазон: шаг ≈ span / 4, плюс один знак, чтобы его было видно.
    const decimals = span > 0 ? Math.min(8, Math.max(0, Math.ceil(-Math.log10(span / 4)) + 1)) : 2;
    const text = value.toFixed(decimals);
    const trimmed = text.includes('.') ? text.replace(/\.?0+$/, '') : text;
    return trimmed === '-0' ? '0' : trimmed;
};

/** Деления оси x у конечной точки: края, середины сторон и сама точка подхода. */
export const ticksAround = (values: number[], target: number): number[] | undefined => {
    if (!values.length) return undefined;
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    if (!(lo < target && target < hi)) return undefined;
    return [lo, (lo + target) / 2, target, (target + hi) / 2, hi];
};

/** Ширина диапазона значений (для точности подписей). */
export const spanOf = (values: number[]): number =>
    values.length ? Math.max(...values) - Math.min(...values) : 0;
