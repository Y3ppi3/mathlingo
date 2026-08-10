// src/games/matrix/fraction.ts
//
// Точная дробная арифметика — общая для всех матричных мини-игр («Побег
// Гаусса-Жордана», «Взлом: Эшелон» и последующих).
//
// Вся арифметика идёт на дробях, а не на float: цель уровня — получить РОВНО
// единичную матрицу / РОВНО ступенчатый вид, а с плавающей точкой
// «1.0000001» никогда не сойдётся точно. mathjs v14 хранит дробь на BigInt
// (n/d/s), так что даже большие числители не теряют точность.
//
// Чистый модуль: никаких импортов React/DOM.
import * as math from 'mathjs';
import type { Fraction } from 'mathjs';

export type Frac = Fraction;

/** Дробь n/d (по умолчанию d=1). d=0 недопустим — mathjs бросит исключение. */
export const fr = (n: number, d = 1): Frac => math.fraction(n, d) as Frac;

export const frAdd = (a: Frac, b: Frac): Frac => math.add(a, b) as Frac;
export const frSub = (a: Frac, b: Frac): Frac => math.subtract(a, b) as Frac;
export const frMul = (a: Frac, b: Frac): Frac => math.multiply(a, b) as Frac;
export const frDiv = (a: Frac, b: Frac): Frac => math.divide(a, b) as Frac;
export const frNeg = (a: Frac): Frac => math.unaryMinus(a) as Frac;

/** Точное равенство двух дробей (mathjs сравнивает по сокращённой форме). */
export const frEquals = (a: Frac, b: Frac): boolean => math.equal(a, b) as boolean;

export const frIsZero = (a: Frac): boolean => math.equal(a, 0) as boolean;
export const frIsOne = (a: Frac): boolean => math.equal(a, 1) as boolean;

/**
 * Человекочитаемый вид: «1/2», «-3», «-7/4». Через toFraction(), а не через
 * внутренние поля n/d/s (в v14 они BigInt) — так формат не зависит от версии.
 */
export const frFormat = (a: Frac): string => a.toFraction();

/**
 * Дробь в обычное число. Нужно там, где точность уже не важна и нужна
 * арифметика с плавающей точкой: idle-доход в секунду, ширина полоски в UI.
 * В проверках «сошлось ли ровно» использовать НЕЛЬЗЯ — ради этого вся
 * арифметика игр и держится на дробях.
 */
export const frToNumber = (a: Frac): number => math.number(a) as number;

/**
 * «Насколько дробь страшная» — максимум из |числителя| и знаменателя.
 * Нужен генератору уровней: сгенерированную матрицу с элементом 417/128
 * человек считать в уме не станет, такой уровень отбраковывается.
 */
export const frMagnitude = (a: Frac): number => {
    const [n, d] = a.toFraction().split('/');
    const num = Math.abs(parseInt(n, 10));
    const den = d === undefined ? 1 : Math.abs(parseInt(d, 10));
    return Math.max(num, den);
};
