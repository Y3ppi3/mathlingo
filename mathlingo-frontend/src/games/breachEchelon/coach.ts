// src/games/breachEchelon/coach.ts
//
// Ближайшая цель для подсказки на поле: первый ненулевой элемент под ведущим,
// который мешает ступенчатому виду. В «Первой ступени» это нижняя левая 1.
// Чистая функция без React; правила уровня и проверку целей не трогает.
import { frFormat } from '../matrix/fraction';
import type { Cells } from '../matrix/rowOps';

export interface EchelonTarget {
    row: number;
    col: number;
}

const isZero = (cells: Cells, i: number, j: number) => frFormat(cells[i][j]) === '0';

/**
 * Идём по столбцам левого блока, как метод Гаусса: ищем ведущий элемент и
 * первый ненулевой под ним. Если ведущего нет на своём месте (нужна
 * перестановка), подсказку не даём — пусть игрок решает сам.
 */
export const nextEchelonTarget = (cells: Cells, coefCols: number): EchelonTarget | null => {
    let pivotRow = 0;
    for (let col = 0; col < coefCols && pivotRow < cells.length; col += 1) {
        let found = -1;
        for (let i = pivotRow; i < cells.length; i += 1) {
            if (!isZero(cells, i, col)) { found = i; break; }
        }
        if (found === -1) continue;
        if (found !== pivotRow) return null;
        for (let i = pivotRow + 1; i < cells.length; i += 1) {
            if (!isZero(cells, i, col)) return { row: i, col };
        }
        pivotRow += 1;
    }
    return null;
};
