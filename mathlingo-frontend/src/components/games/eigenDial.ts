// src/components/games/eigenDial.ts
//
// Геометрия циферблата «Стрелки Судьбы» — общая для обоих режимов игры:
// «Прицел судьбы» (EigenArrowGame) и «Приговор» (EigenFateGame). Раньше жила
// прямо в компоненте; вынесена, чтобы второй экран рисовал ту же стрелку, а не
// свою похожую — иначе одна и та же линия оказывалась бы в двух местах под
// разными углами.
//
// Только числа и строки для SVG: ни React, ни DOM.

export const CX = 150;
export const CY = 150;
export const R = 118;
export const RAD = Math.PI / 180;

/** Точка на циферблате по линейному углу (экранный Y вниз, поэтому −sin). */
export const point = (aDeg: number, r: number): [number, number] => {
    const a = aDeg * RAD;
    return [CX + r * Math.cos(a), CY - r * Math.sin(a)];
};

/** Треугольная «голова» стрелки у обода — points для <polygon>. */
export const arrowHead = (aDeg: number): string => {
    const a = aDeg * RAD;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const [tx, ty] = [CX + R * c, CY - R * s];
    const baseR = R - 15;
    const [bx, by] = [CX + baseR * c, CY - baseR * s];
    // Перпендикуляр в экранных координатах.
    const px = s;
    const py = c;
    return `${tx},${ty} ${bx + 7 * px},${by + 7 * py} ${bx - 7 * px},${by - 7 * py}`;
};

/** Линейный угол по клику внутри SVG 300×300, [0, 180). */
export const angleFromClick = (
    clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number },
): number => {
    const x = ((clientX - rect.left) / rect.width) * 300 - CX;
    const y = -(((clientY - rect.top) / rect.height) * 300 - CY);
    return ((Math.atan2(y, x) / RAD) % 180 + 180) % 180;
};
