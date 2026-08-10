// src/games/gaussJordan/engine.ts
//
// Ядро игры «Побег Гаусса-Жордана»: расширенная матрица [A|I] и цель —
// превратить левый блок в единичную матрицу, после чего в правом блоке сама
// собой оказывается A⁻¹.
//
// Сами элементарные преобразования и распознавание форм живут в общем модуле
// src/games/matrix (их делит «Взлом: Эшелон» и следующие матричные игры) —
// здесь остаётся только специфика этой игры: сборка [A|I], разделение на
// блоки и «защёлкивание» столбцов для видимого прогресса. Обёртки сохраняют
// прежнюю сигнатуру Board, поэтому UI и тесты игры не менялись.
//
// Операции ЧИСТЫЕ и ИММУТАБЕЛЬНЫЕ — каждая возвращает новую доску, не трогая
// исходную. Это нужно для Undo/Reset в UI: историю ходов можно хранить как
// список досок, ничего не клонируя вручную.
//
// Никаких импортов React/DOM.
import { Frac, fr, frEquals, frIsZero } from './fraction';
import {
    combineRows as combineCells, scaleRow as scaleCells, swapRows as swapCells,
} from '../matrix/rowOps';
import { block, isIdentityBlock } from '../matrix/forms';

export type Row = Frac[]; // длина 2n: [A-часть | I-часть]

export interface Board {
    size: number; // n — порядок матрицы
    rows: Row[];  // n строк по 2n дробей
}

/**
 * Строит расширенную матрицу [A | I] из квадратной числовой матрицы.
 * Бросает исключение, если матрица не квадратная (валидацию вырожденности
 * см. в solver.ts — здесь только форма).
 */
export const buildAugmented = (matrix: number[][]): Board => {
    const n = matrix.length;
    if (n === 0) throw new Error('Пустая матрица');
    for (const row of matrix) {
        if (row.length !== n) throw new Error('Матрица должна быть квадратной');
    }

    const rows: Row[] = matrix.map((row, i) => {
        const left = row.map((value) => fr(value));
        const right = Array.from({ length: n }, (_, j) => fr(i === j ? 1 : 0));
        return [...left, ...right];
    });

    return { size: n, rows };
};

/** Левый n×n блок (текущее состояние A). */
export const leftBlock = (board: Board): Frac[][] => block(board.rows, 0, board.size);

/** Правый n×n блок — это A⁻¹, когда доска решена. */
export const rightBlock = (board: Board): Frac[][] => block(board.rows, board.size, board.size);

/**
 * Какие столбцы левого блока уже «закрыты» — совпадают с соответствующим
 * столбцом единичной матрицы (1 в строке j, 0 в остальных). Возвращает
 * массив длины n. Используется UI для видимого прогресса и подсветки
 * защёлкнувшихся столбцов (гольф-«сок»).
 */
export const solvedColumns = (board: Board): boolean[] => {
    const n = board.size;
    const result: boolean[] = [];
    for (let j = 0; j < n; j++) {
        let ok = true;
        for (let i = 0; i < n; i++) {
            const cell = board.rows[i][j];
            if (!(i === j ? frEquals(cell, fr(1)) : frIsZero(cell))) {
                ok = false;
                break;
            }
        }
        result.push(ok);
    }
    return result;
};

/** Доска решена, если левый блок — единичная матрица. */
export const isSolved = (board: Board): boolean => isIdentityBlock(board.rows, 0, board.size);

/**
 * Операция «Умножить»: строка i умножается на ненулевой множитель.
 * Нулевой множитель запрещён — он необратим (уничтожает информацию строки) и
 * не является элементарным преобразованием.
 */
export const scaleRow = (board: Board, i: number, factor: Frac): Board =>
    ({ size: board.size, rows: scaleCells(board.rows, i, factor) });

/**
 * Операция «Сложить»: к строке target прибавляется строка source, умноженная
 * на factor (target += factor · source). target и source обязаны различаться —
 * иначе это скрытое масштабирование, а не сложение строк.
 */
export const combineRows = (board: Board, target: number, source: number, factor: Frac): Board =>
    ({ size: board.size, rows: combineCells(board.rows, target, source, factor) });

/** Операция «Поменять»: меняет местами строки i и j (i === j — no-op). */
export const swapRows = (board: Board, i: number, j: number): Board => {
    const rows = swapCells(board.rows, i, j);
    // swapCells при i === j возвращает тот же массив — сохраняем и ссылку на
    // доску, чтобы no-op не выглядел для React как новое состояние.
    return rows === board.rows ? board : { size: board.size, rows };
};
