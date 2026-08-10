// src/games/convergenceSolitaire/fraction.ts
//
// Точные дроби для «Раскладки сходимости». Карты сравниваются между колодами
// на РАВЕНСТВО — от этого зависит, на какой карте колода перестаёт быть похожей
// на чужую. С float такое сравнение зависело бы от последнего бита, поэтому
// вся арифметика целочисленная.
//
// Знак живёт в числителе, знаменатель всегда положительный, дробь всегда
// сокращена — тогда равенство дробей это равенство пар чисел.

export interface Fraction {
    num: number;
    den: number;
}

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

export const frac = (num: number, den = 1): Fraction => {
    if (den === 0) throw new Error('дробь со знаменателем ноль');
    if (!Number.isInteger(num) || !Number.isInteger(den)) {
        throw new Error(`дробь ${num}/${den} не из целых`);
    }
    const sign = den < 0 ? -1 : 1;
    const divisor = gcd(Math.abs(num), Math.abs(den)) || 1;
    return { num: (sign * num) / divisor, den: Math.abs(den) / divisor };
};

export const mul = (a: Fraction, b: Fraction): Fraction => frac(a.num * b.num, a.den * b.den);

export const add = (a: Fraction, b: Fraction): Fraction =>
    frac(a.num * b.den + b.num * a.den, a.den * b.den);

export const powFrac = (a: Fraction, exponent: number): Fraction => {
    if (exponent < 0 || !Number.isInteger(exponent)) throw new Error(`степень ${exponent} недопустима`);
    let result = frac(1);
    for (let i = 0; i < exponent; i += 1) result = mul(result, a);
    return result;
};

export const eq = (a: Fraction, b: Fraction): boolean => a.num === b.num && a.den === b.den;

export const toNumber = (a: Fraction): number => a.num / a.den;

export const abs = (a: Fraction): Fraction => frac(Math.abs(a.num), a.den);

/** Меньше ли дробь единицы по модулю — критерий сходимости геометрической. */
export const lessThanOne = (a: Fraction): boolean => Math.abs(a.num) < a.den;

/** Печать для игрока: минус типографский, а не дефис. */
export const format = (a: Fraction): string => {
    const sign = a.num < 0 ? '−' : '';
    const num = Math.abs(a.num);
    return a.den === 1 ? `${sign}${num}` : `${sign}${num}/${a.den}`;
};

/** Не вылезли ли числитель и знаменатель за пределы точных целых. */
export const isExact = (a: Fraction): boolean =>
    Number.isSafeInteger(a.num) && Number.isSafeInteger(a.den);
