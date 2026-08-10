// src/games/matrix/forms.ts
//
// Распознавание канонических форм матрицы. Это «условия победы» матричных
// мини-игр: «Побег Гаусса-Жордана» проверяет единичный блок, «Взлом: Эшелон»
// после КАЖДОГО хода прогоняет текущее состояние через все активные цели.
//
// Важно: во всех проверках можно ограничить число ведущих столбцов
// (coefCols) — у расширенной матрицы [A|I] или [A|b] ступенчатость
// определяется коэффициентной частью, а правый блок просто «едет следом».
// Без этого ограничения значения из b ошибочно считались бы ведущими.
//
// Никаких импортов React/DOM.
import { Cells, colCount } from './rowOps';
import { Frac, frEquals, frIsOne, frIsZero, fr } from './fraction';

/** Индекс первого ненулевого элемента строки в пределах width; -1 для нулевой. */
export const pivotIndex = (row: Frac[], width: number): number => {
    for (let j = 0; j < width; j++) {
        if (!frIsZero(row[j])) return j;
    }
    return -1;
};

/**
 * Ступенчатый вид (REF): нулевые строки внизу, а у ненулевых ведущие
 * элементы строго сдвигаются вправо сверху вниз.
 *
 * Ведущую единицу здесь НЕ требуем — это отличие REF от RREF, и на нём
 * держится прогрессия тиров: тир 1 закрывается на REF, тир 2 требует довести
 * до RREF. Если бы REF требовал единиц, «короткая» цель перестала бы быть
 * честным префиксом «длинной».
 */
export const isREF = (cells: Cells, coefCols: number = colCount(cells)): boolean => {
    let previousPivot = -1;
    let seenZeroRow = false;

    for (const row of cells) {
        const pivot = pivotIndex(row, coefCols);
        if (pivot === -1) {
            seenZeroRow = true;
            continue;
        }
        if (seenZeroRow) return false;      // ненулевая строка ниже нулевой
        if (pivot <= previousPivot) return false; // ступенька не сдвинулась вправо
        previousPivot = pivot;
    }
    return true;
};

/**
 * Приведённый ступенчатый вид (RREF): REF + каждый ведущий элемент равен 1 +
 * в его столбце больше ничего нет.
 */
export const isRREF = (cells: Cells, coefCols: number = colCount(cells)): boolean => {
    if (!isREF(cells, coefCols)) return false;

    for (let i = 0; i < cells.length; i++) {
        const pivot = pivotIndex(cells[i], coefCols);
        if (pivot === -1) continue;
        if (!frIsOne(cells[i][pivot])) return false;
        for (let k = 0; k < cells.length; k++) {
            if (k !== i && !frIsZero(cells[k][pivot])) return false;
        }
    }
    return true;
};

/**
 * Блок size×size, начинающийся со столбца offset, равен единичной матрице.
 * Для [A|I]: isIdentityBlock(cells, 0, n) означает, что игрок довёл левый
 * блок до I, а значит справа сам собой проступил A⁻¹.
 */
export const isIdentityBlock = (cells: Cells, offset: number, size: number): boolean => {
    if (cells.length < size || colCount(cells) < offset + size) return false;
    for (let i = 0; i < size; i++) {
        for (let j = 0; j < size; j++) {
            const cell = cells[i][offset + j];
            if (!(i === j ? frIsOne(cell) : frIsZero(cell))) return false;
        }
    }
    return true;
};

/** Подматрица: size столбцов начиная с offset. */
export const block = (cells: Cells, offset: number, size: number): Frac[][] =>
    cells.map((row) => row.slice(offset, offset + size));

/**
 * Решение СЛАУ из расширенной матрицы [A|b] с квадратным A размера n.
 * Возвращает вектор x, только когда коэффициентная часть доведена ровно до
 * единичной — то есть решение уже читается прямо из последнего столбца и
 * догадываться игроку не о чем. null означает «ещё не доведено».
 */
export const extractSolution = (cells: Cells, n: number): Frac[] | null => {
    if (!isIdentityBlock(cells, 0, n)) return null;
    return cells.slice(0, n).map((row) => row[n]);
};

/** Совпадение двух векторов дробей поэлементно. */
export const vectorEquals = (a: readonly Frac[], b: readonly Frac[]): boolean =>
    a.length === b.length && a.every((value, i) => frEquals(value, b[i]));

/** Единичная матрица n×n в дробях. */
export const identityCells = (n: number): Cells =>
    Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => fr(i === j ? 1 : 0)));
