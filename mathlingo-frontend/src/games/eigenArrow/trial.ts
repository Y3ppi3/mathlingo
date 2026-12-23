// src/games/eigenArrow/trial.ts
//
// Пробное умножение перед первым прогнозом «Стрелки Судьбы». Отдельно от
// оцениваемого раунда: ни тиков, ни звёзд, ни прогресса. Матрица с диагональю
// (2, 1) и вектор (1, 1): одно умножение даёт (2, 1) — горизонтальная
// координата удвоилась, вертикальная сохранилась. Дальше (4, 1), (8, 1)…
// стрелка ложится на горизонталь — туда и смотрит прогноз.
// Чистый модуль без React: компонент только рисует.
import { matVec, type Mat2, type Vec2 } from './vector';

export const TRIAL_MATRIX: Mat2 = [[2, 0], [0, 1]];
export const TRIAL_START: Vec2 = [1, 1];
/** К какому уровню привязан пример: первый уровень с той же идеей. */
export const TRIAL_LEVEL_ID = 'ea-1';

/** Цепочка точных (ненормированных) векторов: v, Av, A²v, … */
export const trialChain = (steps: number): Vec2[] => {
    const chain: Vec2[] = [TRIAL_START];
    for (let i = 0; i < steps; i += 1) chain.push(matVec(TRIAL_MATRIX, chain[chain.length - 1]));
    return chain;
};

/** Угол к горизонтальной оси, градусы, одна цифра после запятой. */
export const slopeAngle = (v: Vec2): number => Math.round((Math.atan2(v[1], v[0]) * 1800) / Math.PI) / 10;

export const vecText = (v: Vec2): string => `(${v[0]}, ${v[1]})`;

/** Расписанное умножение: «(2·1 + 0·1, 0·1 + 1·1) = (2, 1)». */
export const productText = (v: Vec2): string => {
    const [[a, b], [c, d]] = TRIAL_MATRIX;
    const out = matVec(TRIAL_MATRIX, v);
    return `(${a}·${v[0]} + ${b}·${v[1]}, ${c}·${v[0]} + ${d}·${v[1]}) = ${vecText(out)}`;
};

export const TRIAL_EXPLANATION =
    'Горизонтальная координата удвоилась (1 → 2), вертикальная сохранилась (1 → 1): '
    + 'стрелка наклонилась к горизонтали.';

/** Связь с прогнозом: что будет после нескольких шагов. */
export const forecastText = (): string => {
    const chain = trialChain(4).slice(2);   // (2, 1) уже показан — дальше со следующего
    const angles = trialChain(4).map((v) => `${String(slopeAngle(v)).replace('.', ',')}°`).join(' → ');
    return `Дальше ${chain.map(vecText).join(', ')}… Угол к горизонтали: ${angles}. `
        + 'С каждым шагом горизонталь удваивается, а вертикаль стоит, — стрелка ложится на горизонтальную ось. '
        + 'Это и есть направление, которое нужно предсказать: туда, куда матрица растягивает сильнее всего.';
};
