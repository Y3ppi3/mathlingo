// src/games/gaussJordan/fraction.ts
//
// Реализация переехала в общий модуль src/games/matrix/fraction.ts: та же
// дробная арифметика нужна «Взлому: Эшелон» и следующим матричным играм, а
// две копии обязательно разойдутся. Здесь оставлен ре-экспорт, чтобы не
// трогать импорты работающей игры и её тесты.
export {
    fr, frAdd, frDiv, frEquals, frFormat, frIsOne, frIsZero, frMagnitude,
    frMul, frNeg, frSub, type Frac,
} from '../matrix/fraction';
