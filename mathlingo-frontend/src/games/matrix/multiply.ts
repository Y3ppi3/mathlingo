// src/games/matrix/multiply.ts
//
// Умножение матриц и действие матрицы на вектор — вторая половина общего
// матричного ядра. Если rowOps/forms отвечают на вопрос «как привести матрицу
// к виду», то этот модуль отвечает на вопрос «что матрица ДЕЛАЕТ с вектором»
// и «что делает композиция нескольких матриц подряд».
//
// Ради этого модуля существует «Империя базисов»: там вся игра построена на
// том, что composeChain([A, B]) и composeChain([B, A]) — разные матрицы.
//
// Всё на точных дробях. Здесь это не про «ровно единичную матрицу», как в
// forms.ts, а про совпадение выхода цепочки с заказом: на float выход
// 23.999999998 не равен заказанным 24, и заказ нельзя было бы закрыть.
//
// Никаких импортов React/DOM.
import { Frac, fr, frAdd, frEquals, frMul } from './fraction';
import { Cells, cellsFromNumbers, colCount } from './rowOps';

/** Вектор-столбец в дробях. */
export type Vec = Frac[];

/** Вектор из чисел. */
export const vecFromNumbers = (values: number[]): Vec => values.map((value) => fr(value));

/**
 * Произведение a · b. Проверяет согласованность размеров: число столбцов a
 * должно равняться числу строк b — иначе произведение не определено, и молча
 * вернуть что-то «похожее» здесь хуже, чем упасть.
 */
export const matMul = (a: Cells, b: Cells): Cells => {
    const inner = colCount(a);
    if (inner !== b.length) {
        throw new Error(`matMul: несогласованные размеры — ${a.length}×${inner} и ${b.length}×${colCount(b)}`);
    }
    const width = colCount(b);
    return a.map((row) =>
        Array.from({ length: width }, (_, j) => {
            let sum = fr(0);
            for (let k = 0; k < inner; k++) {
                sum = frAdd(sum, frMul(row[k], b[k][j]));
            }
            return sum;
        }),
    );
};

/** Действие матрицы на вектор-столбец: m · v. */
export const matApply = (m: Cells, v: readonly Frac[]): Vec => {
    if (colCount(m) !== v.length) {
        throw new Error(`matApply: матрица ${m.length}×${colCount(m)} не применима к вектору длины ${v.length}`);
    }
    return m.map((row) => row.reduce((sum, cell, j) => frAdd(sum, frMul(cell, v[j])), fr(0)));
};

/**
 * Матрица всей цепочки цехов. Порядок здесь — главное место всей игры:
 * chain[0] стоит ПЕРВЫМ по ходу сырья, значит применяется к вектору раньше
 * всех, значит в произведении стоит СПРАВА:
 *
 *     out = M_k · … · M_2 · M_1 · v
 *
 * Перепутать порядок — значит получить работающую игру, которая учит
 * неправильному: цепочка «Плавильня → Огранка» давала бы результат
 * «Огранка → Плавильня». Поэтому свёртка идёт слева направо с умножением
 * нового цеха СЛЕВА к накопленному произведению.
 *
 * Пустая цепочка — это тождественное преобразование, но размер единичной
 * матрицы из пустого списка не выводится, поэтому его передают явно.
 */
export const composeChain = (chain: readonly Cells[], dimension: number): Cells => {
    let result: Cells = Array.from({ length: dimension }, (_, i) =>
        Array.from({ length: dimension }, (_, j) => fr(i === j ? 1 : 0)),
    );
    for (const stage of chain) {
        result = matMul(stage, result);
    }
    return result;
};

/**
 * Выход цепочки на входном векторе. Отдельная функция, а не composeChain +
 * matApply на месте вызова: для цепочки из k цехов последовательное
 * применение к вектору — это k умножений матрицы на вектор (O(k·n²)) против
 * k умножений матриц (O(k·n³)), и в live-превью это считается на каждый
 * перебор позиции вставки.
 */
export const chainOutput = (chain: readonly Cells[], input: readonly Frac[]): Vec => {
    let current: Vec = input.slice();
    for (const stage of chain) {
        current = matApply(stage, current);
    }
    return current;
};

/** Поэлементное равенство матриц. */
export const matEquals = (a: Cells, b: Cells): boolean =>
    a.length === b.length &&
    colCount(a) === colCount(b) &&
    a.every((row, i) => row.every((cell, j) => frEquals(cell, b[i][j])));

/**
 * Коммутируют ли две матрицы (a·b === b·a). Нужно генератору заказов:
 * уровень, где все цеха попарно коммутируют, математически корректен, но
 * бессмыслен — любой порядок даёт один результат, и игрок не может ошибиться,
 * а значит и не может ничему научиться. Такие наборы отбраковываются.
 */
export const commutes = (a: Cells, b: Cells): boolean => matEquals(matMul(a, b), matMul(b, a));

/** Матрица из чисел — реэкспорт под именем, читаемым в контексте умножения. */
export const matFromNumbers = cellsFromNumbers;
