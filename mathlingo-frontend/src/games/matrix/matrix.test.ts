// src/games/matrix/matrix.test.ts
//
// Тесты общего матричного ядра. Оно обслуживает сразу несколько игр, поэтому
// проверяется отдельно от них: ошибка здесь ломает и «Побег Гаусса-Жордана»,
// и «Взлом: Эшелон» одновременно.
import { describe, expect, it } from 'vitest';
import { fr, frEquals, frFormat, frMagnitude } from './fraction';
import {
    applyRowOp, cellsFromNumbers, combineRows, formatRowOp, invertRowOp,
    rowOpKey, scaleRow, swapRows, type RowOp,
} from './rowOps';
import { extractSolution, identityCells, isIdentityBlock, isREF, isRREF, pivotIndex, vectorEquals } from './forms';
import {
    chainOutput, commutes, composeChain, matApply, matEquals, matMul, vecFromNumbers,
} from './multiply';

const nums = (cells: ReturnType<typeof cellsFromNumbers>): string[][] =>
    cells.map((row) => row.map(frFormat));

describe('fraction', () => {
    it('frMagnitude оценивает «страшность» дроби', () => {
        expect(frMagnitude(fr(3))).toBe(3);
        expect(frMagnitude(fr(-7))).toBe(7);
        expect(frMagnitude(fr(3, 128))).toBe(128);
        expect(frMagnitude(fr(4, 2))).toBe(2); // сокращается до 2/1
    });
});

describe('rowOps', () => {
    const base = cellsFromNumbers([[1, 2], [3, 4]]);

    it('операции не мутируют исходную таблицу', () => {
        const before = nums(base);
        swapRows(base, 0, 1);
        scaleRow(base, 0, fr(5));
        combineRows(base, 0, 1, fr(2));
        expect(nums(base)).toEqual(before);
    });

    it('scaleRow запрещает нулевой множитель', () => {
        expect(() => scaleRow(base, 0, fr(0))).toThrow();
    });

    it('combineRows запрещает target === source', () => {
        expect(() => combineRows(base, 1, 1, fr(2))).toThrow();
    });

    it('выход за границы строк — ошибка, а не тихая порча матрицы', () => {
        expect(() => swapRows(base, 0, 5)).toThrow(RangeError);
        expect(() => scaleRow(base, -1, fr(2))).toThrow(RangeError);
    });

    it('invertRowOp возвращает матрицу ровно в исходное состояние', () => {
        const ops: RowOp[] = [
            { kind: 'swap', i: 0, j: 1 },
            { kind: 'scale', row: 1, factor: fr(3) },
            { kind: 'scale', row: 0, factor: fr(-1, 2) },
            { kind: 'combine', target: 0, source: 1, factor: fr(2) },
            { kind: 'combine', target: 1, source: 0, factor: fr(-3, 4) },
        ];
        for (const op of ops) {
            const forward = applyRowOp(base, op);
            const back = applyRowOp(forward, invertRowOp(op));
            expect(nums(back)).toEqual(nums(base));
        }
    });

    it('formatRowOp читается по-человечески', () => {
        expect(formatRowOp({ kind: 'swap', i: 0, j: 2 })).toBe('R1 ↔ R3');
        expect(formatRowOp({ kind: 'scale', row: 1, factor: fr(1, 3) })).toBe('R2 × 1/3');
        expect(formatRowOp({ kind: 'combine', target: 2, source: 0, factor: fr(-2) })).toBe('R3 −= 2·R1');
        expect(formatRowOp({ kind: 'combine', target: 1, source: 0, factor: fr(1) })).toBe('R2 += R1');
    });

    it('rowOpKey не различает порядок строк в перестановке', () => {
        expect(rowOpKey({ kind: 'swap', i: 0, j: 2 })).toBe(rowOpKey({ kind: 'swap', i: 2, j: 0 }));
    });
});

describe('forms', () => {
    it('pivotIndex находит ведущий элемент в пределах ширины', () => {
        const row = cellsFromNumbers([[0, 0, 5, 7]])[0];
        expect(pivotIndex(row, 4)).toBe(2);
        expect(pivotIndex(row, 2)).toBe(-1); // в первых двух столбцах нулей достаточно
    });

    it('isREF: ступеньки строго вправо, нулевые строки внизу', () => {
        expect(isREF(cellsFromNumbers([[2, 1, 0], [0, 3, 1], [0, 0, 5]]))).toBe(true);
        expect(isREF(cellsFromNumbers([[2, 1, 0], [0, 0, 0], [0, 0, 5]]))).toBe(false); // нулевая строка выше
        expect(isREF(cellsFromNumbers([[0, 1, 0], [1, 0, 0], [0, 0, 5]]))).toBe(false); // ступенька влево
        expect(isREF(cellsFromNumbers([[2, 1, 0], [0, 3, 1], [0, 0, 0]]))).toBe(true);
    });

    it('REF не требует ведущих единиц — иначе цель «ступень» не была бы префиксом RREF', () => {
        const dirty = cellsFromNumbers([[7, 1], [0, 4]]);
        expect(isREF(dirty)).toBe(true);
        expect(isRREF(dirty)).toBe(false);
    });

    it('isRREF требует единиц и чистых столбцов', () => {
        expect(isRREF(identityCells(3))).toBe(true);
        expect(isRREF(cellsFromNumbers([[1, 2], [0, 1]]))).toBe(false); // столбец ведущего не очищен
        expect(isRREF(cellsFromNumbers([[1, 0], [0, 1]]))).toBe(true);
    });

    it('форма считается по коэффициентной части расширенной матрицы', () => {
        // [A|b], где вторая строка коэффициентов нулевая. По коэффициентной
        // части это нулевая строка внизу — форма приведённая. Без ограничения
        // ширины свободный член 9 ошибочно считается ведущим элементом (и не
        // равен 1), из-за чего форма перестаёт распознаваться.
        const augmented = cellsFromNumbers([[1, 0, 5], [0, 0, 9]]);
        expect(isRREF(augmented, 2)).toBe(true);
        expect(isRREF(augmented)).toBe(false);
    });

    it('isIdentityBlock видит единичный блок со смещением', () => {
        const cells = cellsFromNumbers([[3, 1, 1, 0], [2, 4, 0, 1]]);
        expect(isIdentityBlock(cells, 2, 2)).toBe(true);
        expect(isIdentityBlock(cells, 0, 2)).toBe(false);
    });

    it('extractSolution читает x только из доведённой матрицы', () => {
        expect(extractSolution(cellsFromNumbers([[1, 0, 5], [0, 1, -2]]), 2)!.map(frFormat))
            .toEqual(['5', '-2']);
        // Ещё не доведено — ответа нет, догадываться игроку не предлагается.
        expect(extractSolution(cellsFromNumbers([[1, 3, 5], [0, 1, -2]]), 2)).toBeNull();
    });

    it('identityCells строит единичную матрицу', () => {
        const i3 = identityCells(3);
        expect(frEquals(i3[1][1], fr(1))).toBe(true);
        expect(frEquals(i3[1][2], fr(0))).toBe(true);
    });
});

describe('multiply', () => {
    // «Сдвиг»: ко второй координате прибавляется первая.
    const shear = cellsFromNumbers([[1, 0], [1, 1]]);
    // «Удвоитель»: первая координата удваивается.
    const doubler = cellsFromNumbers([[2, 0], [0, 1]]);

    it('matMul считает произведение', () => {
        expect(nums(matMul(shear, doubler))).toEqual([['2', '0'], ['2', '1']]);
        expect(nums(matMul(doubler, shear))).toEqual([['2', '0'], ['1', '1']]);
    });

    it('matMul умеет неквадратные матрицы и падает на несогласованных', () => {
        const a = cellsFromNumbers([[1, 2, 3], [4, 5, 6]]);   // 2×3
        const b = cellsFromNumbers([[1, 0], [0, 1], [1, 1]]); // 3×2
        expect(nums(matMul(a, b))).toEqual([['4', '5'], ['10', '11']]);
        expect(() => matMul(a, a)).toThrow();
    });

    it('умножение на единичную ничего не меняет', () => {
        expect(matEquals(matMul(shear, identityCells(2)), shear)).toBe(true);
        expect(matEquals(matMul(identityCells(2), shear), shear)).toBe(true);
    });

    it('matApply применяет матрицу к вектору', () => {
        const v = vecFromNumbers([3, 1]);
        expect(matApply(shear, v).map(frFormat)).toEqual(['3', '4']);
        expect(() => matApply(shear, vecFromNumbers([1, 2, 3]))).toThrow();
    });

    it('composeChain применяет ПЕРВЫЙ цех первым — иначе игра учила бы наоборот', () => {
        // Цепочка [сдвиг, удвоитель]: сырьё сначала проходит сдвиг.
        // Значит в произведении сдвиг стоит справа: удвоитель · сдвиг.
        expect(matEquals(composeChain([shear, doubler], 2), matMul(doubler, shear))).toBe(true);
        expect(matEquals(composeChain([doubler, shear], 2), matMul(shear, doubler))).toBe(true);
    });

    it('пустая цепочка — тождественное преобразование', () => {
        expect(matEquals(composeChain([], 3), identityCells(3))).toBe(true);
    });

    it('те же цеха в другом порядке дают другой выход — это и есть вся игра', () => {
        const input = vecFromNumbers([3, 1]);
        const forward = chainOutput([shear, doubler], input);
        const reversed = chainOutput([doubler, shear], input);
        expect(forward.map(frFormat)).toEqual(['6', '4']);
        expect(reversed.map(frFormat)).toEqual(['6', '7']);
        expect(vectorEquals(forward, reversed)).toBe(false);
    });

    it('chainOutput и composeChain дают один результат', () => {
        const input = vecFromNumbers([5, -2]);
        const chain = [shear, doubler, shear];
        expect(vectorEquals(
            chainOutput(chain, input),
            matApply(composeChain(chain, 2), input),
        )).toBe(true);
    });

    it('commutes отличает коммутирующие пары от некоммутирующих', () => {
        expect(commutes(shear, doubler)).toBe(false);
        // Две диагональные матрицы коммутируют всегда — набор только из таких
        // цехов даёт уровень, где порядок не важен, и генератор его отбракует.
        const scaleA = cellsFromNumbers([[3, 0], [0, 1]]);
        const scaleB = cellsFromNumbers([[1, 0], [0, 5]]);
        expect(commutes(scaleA, scaleB)).toBe(true);
        expect(commutes(shear, identityCells(2))).toBe(true);
    });
});
