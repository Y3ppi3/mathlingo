// src/games/basisEmpire/economy.ts
//
// Фоновая экономика завода: с какой скоростью цепочка производит, сколько
// успевает накопиться на складе и что игрок забирает, вернувшись.
//
// ПОЧЕМУ ЗДЕСЬ НЕТ M^t И ДИАГОНАЛИЗАЦИИ (раздел 5 роадмапа).
// Роадмап предлагал прогонять сам вектор ресурсов через цепочку раз за разом:
// v ← M·v каждый тик, а за оффлайн — M^t·v через собственные значения. Такая
// экономика неиграбельна: рост идёт как λ^t, и уже при λ=1.001 за сутки
// вектор растёт примерно в 10^37 раз, а за двое суток выходит за double.
// Оттуда же росли открытые вопросы роадмапа про «взрывной рост» и про
// fallback на жорданову форму для недиагонализируемых матриц.
//
// Здесь цепочка переводит БАЗОВОЕ СЫРЬЁ В СКОРОСТЬ ПРОИЗВОДСТВА:
//     rate = value(M_k · … · M_1 · v_base),
// а ресурс копится линейно (rate · Δt). Матрица применяется РОВНО ОДИН РАЗ,
// поэтому нет ни степеней матрицы, ни диагонализации, ни переполнения — и ни
// одного из трёх вопросов роадмапа. Математическая суть игры при этом цела
// полностью: rate по-прежнему зависит от ПОРЯДКА цехов.
//
// Никаких импортов React/DOM.
import { frToNumber } from '../matrix/fraction';
import { chainOutput, vecFromNumbers } from '../matrix/multiply';
import { BASE_INPUT, RESOURCE_VALUE, workshopById } from './workshops';

/** Базовая вместимость склада и прибавка за каждый разблокированный цех. */
export const BASE_CAPACITY = 600;
export const CAPACITY_PER_WORKSHOP = 200;

/**
 * Делитель дохода. Без него пустая цепочка давала бы 20 монет в секунду и
 * первый же цех окупался бы за пятнадцать секунд — «вернуться позже» тогда
 * не значит ничего.
 */
const RATE_DIVISOR = 10;

/** Выход цепочки на базовом сырье, в обычных числах (для показа и дохода). */
export const chainOutputNumbers = (chainIds: readonly string[]): number[] => {
    const matrices = chainIds.map((id) => workshopById(id).matrix);
    return chainOutput(matrices, vecFromNumbers([...BASE_INPUT])).map(frToNumber);
};

/** Денежная ценность вектора выхода. */
export const outputValue = (output: readonly number[]): number =>
    output.reduce((sum, amount, i) => sum + amount * RESOURCE_VALUE[i], 0);

/**
 * Монет в секунду при данной цепочке. Пустая цепочка тоже производит: завод
 * работает всегда, цеха его лишь улучшают — иначе новый игрок стоял бы перед
 * пустым экраном без единой монеты и без способа их получить.
 */
export const ratePerSecond = (chainIds: readonly string[]): number =>
    outputValue(chainOutputNumbers(chainIds)) / RATE_DIVISOR;

/** Вместимость склада. Растёт с числом разблокированных цехов. */
export const warehouseCapacity = (unlockedCount: number): number =>
    BASE_CAPACITY + CAPACITY_PER_WORKSHOP * unlockedCount;

/**
 * Сколько лежит на складе спустя elapsedSeconds.
 *
 * Верхняя граница — вместимость склада, а не «кап на оффлайн в 8 часов». Это
 * решает вопрос честности времени начисто: сколько бы ни показывали часы
 * устройства — час, сутки или год, — со склада нельзя забрать больше, чем в
 * него влезает. Заодно это единственная формулировка, которую можно честно
 * объяснить игроку одной строкой: «склад полон».
 *
 * Отрицательный elapsed (часы устройства ушли назад, сервер и клиент
 * разъехались) трактуется как ноль, а не как убыль склада.
 */
export const accrue = (
    stored: number, rate: number, elapsedSeconds: number, capacity: number,
): number => {
    const elapsed = Math.max(0, elapsedSeconds);
    return Math.min(capacity, stored + rate * elapsed);
};

/** За сколько секунд склад наполнится доверху (Infinity при нулевом доходе). */
export const secondsUntilFull = (stored: number, rate: number, capacity: number): number => {
    if (rate <= 0) return Infinity;
    return Math.max(0, (capacity - stored) / rate);
};
