// src/games/tangentBeat/graph.ts
//
// Геометрия графика «Тангенса на бите»: размеры поля и перевод координат
// функции в координаты SVG. Общая для обычного чарта и пробного бита — один
// масштаб, один вид. Никаких импортов React/DOM.

export const GRAPH_W = 640;
export const GRAPH_H = 190;
export const GRAPH_PAD_L = 34;
export const GRAPH_PAD_R = 16;
export const GRAPH_PAD_V = 22;

export interface GraphScale {
    /** Узел/позиция по оси x (0…segments) → x в SVG. */
    x: (pos: number) => number;
    /** Значение функции → y в SVG. */
    y: (value: number) => number;
    lo: number;
    hi: number;
}

export const graphScale = (profile: number[], segments: number): GraphScale => {
    const lo = Math.min(...profile);
    const hi = Math.max(...profile);
    return {
        lo,
        hi,
        x: (pos) => GRAPH_PAD_L + (pos / segments) * (GRAPH_W - GRAPH_PAD_L - GRAPH_PAD_R),
        y: (value) => GRAPH_H - GRAPH_PAD_V - ((value - lo) / Math.max(1, hi - lo)) * (GRAPH_H - 2 * GRAPH_PAD_V),
    };
};
