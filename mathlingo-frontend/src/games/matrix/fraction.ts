// src/games/matrix/fraction.ts
//
// Точная дробная арифметика — общая для всех матричных мини-игр («Побег
// Гаусса-Жордана», «Взлом: Эшелон» и последующих).
//
// Вся арифметика идёт на дробях, а не на float: цель уровня — получить РОВНО
// единичную матрицу / РОВНО ступенчатый вид, а с плавающей точкой
// «1.0000001» никогда не сойдётся точно. fraction.js v5 хранит дробь на BigInt
// (n/d/s), так что даже большие числители не теряют точность.
//
// Берём fraction.js напрямую, а не через mathjs: это ровно та библиотека,
// которой mathjs считает дроби внутри, но весит она ~10 кБ против 430 кБ у
// mathjs целиком. Раньше каждая матричная игра тащила в браузер весь mathjs
// ради восьми операций над дробями.
//
// Чистый модуль: никаких импортов React/DOM.
import { Fraction } from 'fraction.js';

export type Frac = Fraction;

/** Дробь n/d (по умолчанию d=1). d=0 недопустим — fraction.js бросит исключение. */
export const fr = (n: number, d = 1): Frac => new Fraction(n, d);

export const frAdd = (a: Frac, b: Frac): Frac => a.add(b);
export const frSub = (a: Frac, b: Frac): Frac => a.sub(b);
export const frMul = (a: Frac, b: Frac): Frac => a.mul(b);
export const frDiv = (a: Frac, b: Frac): Frac => a.div(b);
export const frNeg = (a: Frac): Frac => a.neg();

/** Точное равенство двух дробей (сравнение идёт по сокращённой форме). */
export const frEquals = (a: Frac, b: Frac): boolean => a.equals(b);

export const frIsZero = (a: Frac): boolean => a.equals(0);
export const frIsOne = (a: Frac): boolean => a.equals(1);

/**
 * Человекочитаемый вид: «1/2», «-3», «-7/4». Через toFraction(), а не через
 * внутренние поля n/d/s (они BigInt) — так формат не зависит от версии.
 */
export const frFormat = (a: Frac): string => a.toFraction();

/**
 * Дробь в обычное число. Нужно там, где точность уже не важна и нужна
 * арифметика с плавающей точкой: idle-доход в секунду, ширина полоски в UI.
 * В проверках «сошлось ли ровно» использовать НЕЛЬЗЯ — ради этого вся
 * арифметика игр и держится на дробях.
 */
export const frToNumber = (a: Frac): number => a.valueOf();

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
