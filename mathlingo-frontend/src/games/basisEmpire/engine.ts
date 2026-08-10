// src/games/basisEmpire/engine.ts
//
// Состояние сборки одного заказа: цепочка, счётчик ходов, попадание в цель.
//
// ЦЕНА ХОДА. Живое превью показывает выход для каждой позиции вставки — это
// сознательное решение (игрок должен ВИДЕТЬ, как позиция меняет результат,
// иначе игра не учит, а загадывает). Но мгновенный отклик без цены
// вырождается в перебор: тыкай подряд, пока не совпадёт. Поэтому считается
// каждый ход, включая снятие цеха, а par равен минимальной длине решения:
// три звезды получает тот, кто поставил всё сразу верно, а не тот, кто
// перебрал полку. Провала при этом нет — заказ сдаётся всегда, «ещё раз»
// существует ради звёзд, а не ради права идти дальше.
//
// Все функции чистые: возвращают новое состояние, не трогая старое.
//
// Никаких импортов React/DOM.
import type { Frac } from '../matrix/fraction';
import { hitsTarget, previewOutput, type Order } from './orders';

export interface OrderRun {
    order: Order;
    /** Цепочка по порядку прохождения сырья: chain[0] применяется первым. */
    chain: string[];
    moves: number;
    done: boolean;
}

/** Сколько ходов сверх par ещё держат две звезды. */
export const SLACK_FOR_TWO_STARS = 2;

export const createRun = (order: Order): OrderRun => ({
    order, chain: [], moves: 0, done: false,
});

/** Цеха полки, ещё не поставленные в цепочку. */
export const availableWorkshops = (run: OrderRun): string[] =>
    run.order.spec.workshopIds.filter((id) => !run.chain.includes(id));

/** Сколько мест в цепочке ещё свободно. */
export const freeSlots = (run: OrderRun): number => run.order.spec.slots - run.chain.length;

/**
 * Можно ли вставить цех в позицию. Позиция — это «щель» между цехами:
 * 0 — в самое начало, chain.length — в конец.
 */
export const canInsert = (run: OrderRun, workshopId: string, position: number): boolean =>
    !run.done
    && freeSlots(run) > 0
    && !run.chain.includes(workshopId)
    && run.order.spec.workshopIds.includes(workshopId)
    && Number.isInteger(position) && position >= 0 && position <= run.chain.length;

/** Какой выход дала бы цепочка, если вставить цех сюда. Ход не тратится. */
export const insertPreview = (run: OrderRun, workshopId: string, position: number): Frac[] => {
    const chain = [...run.chain];
    chain.splice(position, 0, workshopId);
    return previewOutput(chain);
};

const settle = (run: OrderRun, chain: string[]): OrderRun => ({
    order: run.order,
    chain,
    moves: run.moves + 1,
    done: hitsTarget(run.order, chain),
});

export const insertWorkshop = (run: OrderRun, workshopId: string, position: number): OrderRun => {
    if (!canInsert(run, workshopId, position)) return run;
    const chain = [...run.chain];
    chain.splice(position, 0, workshopId);
    return settle(run, chain);
};

export const removeAt = (run: OrderRun, position: number): OrderRun => {
    if (run.done || position < 0 || position >= run.chain.length) return run;
    const chain = [...run.chain];
    chain.splice(position, 1);
    return settle(run, chain);
};

/**
 * Звёзды за сдачу. Считаются только по завершённому заказу: за незакрытый
 * заказ звёзд нет вовсе, а не «одна за старание».
 */
export const starsForRun = (run: OrderRun): number => {
    if (!run.done) return 0;
    if (run.moves <= run.order.par) return 3;
    if (run.moves <= run.order.par + SLACK_FOR_TWO_STARS) return 2;
    return 1;
};
