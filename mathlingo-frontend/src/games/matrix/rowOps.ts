// src/games/matrix/rowOps.ts
//
// Три элементарных преобразования строк — общее ядро матричных мини-игр.
// Работает с «голой» таблицей дробей (Frac[][]) любой формы, в том числе с
// расширенной матрицей [A|I] или [A|b]: операции над строками не знают и не
// должны знать, где проходит граница блоков.
//
// Операции ЧИСТЫЕ и ИММУТАБЕЛЬНЫЕ — каждая возвращает новую таблицу, не
// трогая исходную. Это нужно для Undo/Reset и для истории ходов: её можно
// хранить как список состояний, ничего не клонируя вручную. Дроби mathjs
// иммутабельны сами по себе, поэтому копируем только массивы-контейнеры.
//
// Никаких импортов React/DOM.
import { Frac, fr, frAdd, frFormat, frIsZero, frMul } from './fraction';

/** Строки матрицы. Все строки обязаны быть одной длины (см. assertCells). */
export type Cells = Frac[][];

/**
 * Элементарное преобразование в сериализуемом виде. Именно в этом виде
 * операции лежат в токенах уровня, в истории ходов и в телеметрии, поэтому
 * тип общий, а не приватный для каждой игры.
 */
export type RowOp =
    | { kind: 'swap'; i: number; j: number }
    | { kind: 'scale'; row: number; factor: Frac }
    | { kind: 'combine'; target: number; source: number; factor: Frac };

const assertRowIndex = (cells: Cells, i: number, label: string): void => {
    if (!Number.isInteger(i) || i < 0 || i >= cells.length) {
        throw new RangeError(`${label}: строка ${i} вне диапазона 0..${cells.length - 1}`);
    }
};

/** Строит таблицу дробей из чисел. Проверяет прямоугольность. */
export const cellsFromNumbers = (matrix: number[][]): Cells => {
    if (matrix.length === 0) throw new Error('Пустая матрица');
    const width = matrix[0].length;
    if (matrix.some((row) => row.length !== width)) {
        throw new Error('Матрица должна быть прямоугольной');
    }
    return matrix.map((row) => row.map((value) => fr(value)));
};

/** Копия таблицы на уровне контейнеров (дроби иммутабельны, их не клонируем). */
export const cloneCells = (cells: Cells): Cells => cells.map((row) => row.slice());

/** Число столбцов. Пустая матрица сюда не попадает — её отсекают конструкторы. */
export const colCount = (cells: Cells): number => cells[0].length;

/**
 * «Умножить»: строка i умножается на ненулевой множитель.
 * Нулевой множитель запрещён — он необратим (уничтожает информацию строки) и
 * не является элементарным преобразованием.
 */
export const scaleRow = (cells: Cells, i: number, factor: Frac): Cells => {
    assertRowIndex(cells, i, 'scaleRow');
    if (frIsZero(factor)) throw new Error('scaleRow: множитель не может быть нулём');
    return cells.map((row, idx) => (idx === i ? row.map((cell) => frMul(cell, factor)) : row));
};

/**
 * «Сложить»: target += factor · source. target и source обязаны различаться —
 * иначе это скрытое масштабирование, а не сложение строк (и операция
 * перестаёт быть обратимой при factor = -1).
 */
export const combineRows = (cells: Cells, target: number, source: number, factor: Frac): Cells => {
    assertRowIndex(cells, target, 'combineRows.target');
    assertRowIndex(cells, source, 'combineRows.source');
    if (target === source) throw new Error('combineRows: target и source должны различаться');
    const srcRow = cells[source];
    return cells.map((row, idx) =>
        idx === target ? row.map((cell, j) => frAdd(cell, frMul(srcRow[j], factor))) : row,
    );
};

/** «Поменять»: меняет местами строки i и j (i === j — no-op). */
export const swapRows = (cells: Cells, i: number, j: number): Cells => {
    assertRowIndex(cells, i, 'swapRows.i');
    assertRowIndex(cells, j, 'swapRows.j');
    if (i === j) return cells;
    const rows = cells.slice();
    [rows[i], rows[j]] = [rows[j], rows[i]];
    return rows;
};

/** Применяет операцию в сериализованном виде. */
export const applyRowOp = (cells: Cells, op: RowOp): Cells => {
    switch (op.kind) {
        case 'swap':    return swapRows(cells, op.i, op.j);
        case 'scale':   return scaleRow(cells, op.row, op.factor);
        case 'combine': return combineRows(cells, op.target, op.source, op.factor);
    }
};

/**
 * Обратная операция. Каждое элементарное преобразование обратимо, и это —
 * фундамент генератора уровней «Эшелона»: уровень строится ОТ ЦЕЛИ НАЗАД
 * (взять решённую матрицу и откатить по ней случайные операции), поэтому
 * разрешимость уровня гарантирована по построению, а не проверкой перебором.
 */
export const invertRowOp = (op: RowOp): RowOp => {
    switch (op.kind) {
        case 'swap':    return op; // перестановка — сама себе обратная
        case 'scale':   return { kind: 'scale', row: op.row, factor: fr(1).div(op.factor) as Frac };
        case 'combine': return { kind: 'combine', target: op.target, source: op.source, factor: frMul(op.factor, fr(-1)) };
    }
};

/** Подпись строки для UI: 0 -> «R1». */
export const rowLabel = (i: number): string => `R${i + 1}`;

/** Человекочитаемая запись операции: «R1 ↔ R2», «R2 × 1/3», «R3 += -2·R1». */
export const formatRowOp = (op: RowOp): string => {
    switch (op.kind) {
        case 'swap':
            return `${rowLabel(op.i)} ↔ ${rowLabel(op.j)}`;
        case 'scale':
            return `${rowLabel(op.row)} × ${frFormat(op.factor)}`;
        case 'combine': {
            const f = frFormat(op.factor);
            // «+= -2·R1» читается хуже, чем «-= 2·R1» — приводим знак к слову.
            const negative = f.startsWith('-');
            const sign = negative ? '−=' : '+=';
            const magnitude = negative ? f.slice(1) : f;
            const coefficient = magnitude === '1' ? '' : `${magnitude}·`;
            return `${rowLabel(op.target)} ${sign} ${coefficient}${rowLabel(op.source)}`;
        }
    }
};

/** Ключ операции для сравнения/дедупликации токенов в пуле уровня. */
export const rowOpKey = (op: RowOp): string => {
    switch (op.kind) {
        case 'swap':    return `swap:${Math.min(op.i, op.j)}:${Math.max(op.i, op.j)}`;
        case 'scale':   return `scale:${op.row}:${frFormat(op.factor)}`;
        case 'combine': return `combine:${op.target}:${op.source}:${frFormat(op.factor)}`;
    }
};
