// src/games/matrix/rank.ts
//
// Ранг и линейная независимость — вторая половина общего матричного ядра
// (первая — элементарные операции в rowOps.ts и распознавание форм в
// forms.ts). Нужны «Рецепту ранга», но по сути это тот же метод Гаусса, что
// уже применяют «Побег Гаусса-Жордана» и «Взлом: Эшелон», поэтому живут
// здесь, а не в папке игры.
//
// Всё на точных дробях: ранг — это ответ «да/нет» про зануление, и на float
// вектор (0.1, 0.2, 0.3) мог бы оказаться то зависимым, то независимым в
// зависимости от порядка сложения.
//
// Никаких импортов React/DOM.
import { Frac, fr, frAdd, frDiv, frIsZero, frMul, frNeg, frSub } from './fraction';
import { Cells, cloneCells, colCount } from './rowOps';

/**
 * Ранг матрицы = число ненулевых строк после прямого хода Гаусса.
 * Пустая матрица имеет ранг 0.
 */
export const rank = (cells: Cells): number => {
    if (cells.length === 0) return 0;
    const m = cloneCells(cells);
    const rows = m.length;
    const cols = colCount(m);

    let pivotRow = 0;
    for (let c = 0; c < cols && pivotRow < rows; c++) {
        let pivot = -1;
        for (let i = pivotRow; i < rows; i++) {
            if (!frIsZero(m[i][c])) { pivot = i; break; }
        }
        if (pivot === -1) continue; // столбец пуст — ведущего здесь нет

        [m[pivotRow], m[pivot]] = [m[pivot], m[pivotRow]];
        for (let i = pivotRow + 1; i < rows; i++) {
            if (frIsZero(m[i][c])) continue;
            const factor = frNeg(frDiv(m[i][c], m[pivotRow][c]));
            m[i] = m[i].map((value, j) => frAdd(value, frMul(m[pivotRow][j], factor)));
        }
        pivotRow++;
    }
    return pivotRow;
};

/** Строки матрицы линейно независимы, если ранг равен их количеству. */
export const isIndependent = (cells: Cells): boolean =>
    cells.length === 0 || rank(cells) === cells.length;

/**
 * Добавит ли вектор «новое направление» к уже имеющимся — то есть вырастет ли
 * ранг. Это и есть правило игры «Рецепт ранга»: ингредиент полезен ровно
 * тогда, когда он выводит за пределы текущей линейной оболочки.
 *
 * Важно, что вопрос ОТНОСИТЕЛЬНЫЙ: один и тот же вектор бесполезен при одном
 * наборе в котле и полезен при другом. «Проклятость» ингредиента — свойство
 * ситуации, а не самого ингредиента.
 */
export const addsNewDirection = (existing: Cells, candidate: Frac[]): boolean =>
    rank([...existing, candidate]) > rank(existing);

/**
 * Раскладывает target по векторам basis: ищет коэффициенты x, для которых
 * `Σ xᵢ · basisᵢ = target`. Возвращает null, если target не лежит в оболочке.
 *
 * Нужно для честности: когда ингредиент «не даёт новой сути», игра должна
 * показать ПОЧЕМУ («Уголь = 2 × Мухомор»), а не просто подсветить серым.
 * Иначе распознавание скрытой линейной комбинации превращается в угадайку —
 * ровно то, чего роадмап просил избежать (открытый вопрос №3).
 *
 * Если решение не единственно (basis сам зависим), возвращается частное
 * решение со свободными переменными, равными нулю: для объяснения этого
 * достаточно.
 */
export const expressAsCombination = (basis: Frac[][], target: Frac[]): Frac[] | null => {
    const k = basis.length;
    if (k === 0) return target.every(frIsZero) ? [] : null;

    const dim = target.length;
    if (basis.some((v) => v.length !== dim)) {
        throw new Error('expressAsCombination: размерности векторов не совпадают');
    }

    // Система: столбцы — векторы basis, свободный член — target.
    const m: Cells = Array.from({ length: dim }, (_, r) => [
        ...basis.map((v) => v[r]),
        target[r],
    ]);

    // Гаусс-Жордан по коэффициентной части; запоминаем, какой столбец стал
    // ведущим в какой строке, — из этого потом собирается ответ.
    const pivotOfRow: number[] = new Array(dim).fill(-1);
    let pivotRow = 0;
    for (let c = 0; c < k && pivotRow < dim; c++) {
        let pivot = -1;
        for (let i = pivotRow; i < dim; i++) {
            if (!frIsZero(m[i][c])) { pivot = i; break; }
        }
        if (pivot === -1) continue;

        [m[pivotRow], m[pivot]] = [m[pivot], m[pivotRow]];
        const lead = m[pivotRow][c];
        m[pivotRow] = m[pivotRow].map((value) => frDiv(value, lead));
        for (let i = 0; i < dim; i++) {
            if (i === pivotRow || frIsZero(m[i][c])) continue;
            const factor = m[i][c];
            m[i] = m[i].map((value, j) => frSub(value, frMul(m[pivotRow][j], factor)));
        }
        pivotOfRow[pivotRow] = c;
        pivotRow++;
    }

    // Несовместность: строка вида (0 ... 0 | ненулевой) — target вне оболочки.
    for (let i = 0; i < dim; i++) {
        const allZero = m[i].slice(0, k).every(frIsZero);
        if (allZero && !frIsZero(m[i][k])) return null;
    }

    const x: Frac[] = new Array(k).fill(null).map(() => fr(0));
    for (let i = 0; i < dim; i++) {
        const c = pivotOfRow[i];
        if (c >= 0) x[c] = m[i][k];
    }
    return x;
};
