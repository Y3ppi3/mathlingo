// src/games/slopeSteps.ts
//
// «Наклон»: перед выбором формулы ученик сам прокладывает два отрезка по полю
// направлений (метод ломаных Эйлера). На каждом шаге он подставляет точку в
// y′ = f(x, y) и выбирает наклон. Шаги не оцениваются.
import { math } from '../utils/mathEngine';

export type Point = [number, number];

/** Длина шага по x и число шагов. */
export const STEP = 0.5;
export const STEPS = 2;

// Видимый квадрат 4×4: старт чуть левее центра, чтобы шаги вправо были крупными.
const SPAN = 4;
const LEFT_OF_START = 1.5;

export const viewBounds = ([x, y]: Point) => ({
    xMin: x - LEFT_OF_START, xMax: x - LEFT_OF_START + SPAN, yMin: y - SPAN / 2, yMax: y + SPAN / 2,
});

const round2 = (v: number) => Math.round(v * 100) / 100 + 0; // + 0 убирает «-0»

export function slopeAt(expression: string, [x, y]: Point): number | null {
    try {
        const v = math.evaluate(expression, { x, y });
        return typeof v === 'number' && Number.isFinite(v) ? v : null;
    } catch {
        return null;
    }
}

export const stepFrom = ([x, y]: Point, slope: number): Point => [x + STEP, y + slope * STEP];

export interface SlopeChoice { value: number; correct: boolean }

/**
 * Три различимых наклона по возрастанию: верный и два из типичных ошибок —
 * перепутаны x и y, потерян знак, взята координата вместо значения f.
 */
export function slopeChoices(expression: string, point: Point): SlopeChoice[] | null {
    const exact = slopeAt(expression, point);
    if (exact === null) return null;
    const [x, y] = point;
    const right = round2(exact);
    const values = [right];
    for (const candidate of [slopeAt(expression, [y, x]), -exact, y, x, exact + 1, exact - 1]) {
        if (values.length === 3) break;
        if (candidate === null) continue;
        const v = round2(candidate);
        if (values.every((other) => Math.abs(other - v) >= 0.1)) values.push(v);
    }
    return values.sort((a, b) => a - b).map((value) => ({ value, correct: value === right }));
}

export const formatSlope = (v: number): string => round2(v).toLocaleString('ru-RU').replace('-', '−');

export interface SlopeMismatch { x: number; y: number; curveSlope: number; fieldSlope: number }

// Запас до края графика, чтобы отметка расхождения не обрезалась.
const EDGE = 0.25;

/**
 * Где кривая y(x) расходится с уравнением сильнее всего — среди видимых на
 * графике точек: сначала старт и концы двух шагов, и только если там всё
 * совпадает — середины шагов. null — расхождения нет (так ведёт себя верная).
 * Кривую сверяют именно по наклону: ломаная из крупных шагов сама отходит от
 * решения и для выбора не годится.
 */
export function slopeMismatch(field: string, curve: string, start: Point): SlopeMismatch | null {
    const value = (x: number) => slopeAt(curve, [x, 0]);
    const view = viewBounds(start);
    const worstAt = (offsets: number[]) => {
        let worst: SlopeMismatch | null = null;
        for (const offset of offsets) {
            const x = start[0] + offset * STEP;
            const [y, before, after] = [value(x), value(x - 1e-5), value(x + 1e-5)];
            if (y === null || before === null || after === null) continue;
            if (y < view.yMin + EDGE || y > view.yMax - EDGE) continue;
            const fieldSlope = slopeAt(field, [x, y]);
            if (fieldSlope === null) continue;
            const curveSlope = (after - before) / 2e-5;
            const gap = Math.abs(curveSlope - fieldSlope);
            if (round2(curveSlope) === round2(fieldSlope) || gap < 0.01) continue;
            if (!worst || gap > Math.abs(worst.curveSlope - worst.fieldSlope)) worst = { x, y, curveSlope, fieldSlope };
        }
        return worst;
    };
    return worstAt([0, 1, 2]) ?? worstAt([0.5, 1.5]);
}
