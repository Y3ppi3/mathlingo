// src/games/infiniteDeck/deck.ts
//
// Ядро игры «Бесконечная колода» (роадмап series/infinite-deck).
//
// Роадмап сам признавал в разделе 6 Q2, что порядок розыгрыша влияет только на
// ПРОМЕЖУТОЧНЫЕ суммы, а не на итоговую — то есть главное решение игрока в
// дек-билдере ни на что не влияет. Блокер снят в лоб: ограничение поставлено
// именно на промежуточные суммы. Частичная сумма обязана оставаться в
// КОРИДОРЕ на каждом шаге, а не только в конце. Коридор двусторонний, поэтому
// жадное «сначала все минусы» (оно минимизирует максимум префикса) ломается о
// нижнюю границу — и порядок становится настоящей задачей.
//
// Второй слой из роадмапа сохранён: перед забегом игрок выбирает параметр x,
// карта k стоит c_k · xᵏ. Слишком большой x превращает убывающие карты в
// растущие, и коридор пройти уже нельзя — это и есть радиус сходимости на
// пальцах.
//
// Разрешимость и «пар» (минимум карт) считает перебор по подмножествам, а не
// рука автора. Арифметика двойной точности, но результат от неё не зависит:
// уровень не соберётся, если какая-нибудь достижимая сумма подходит к границе
// коридора или цели ближе, чем на SAFE_MARGIN.
//
// Никаких импортов React/DOM.

export interface DeckSpec {
    level_id: string;
    title: string;
    tier: 1 | 2 | 3 | 4;
    story: string;
    /** Коэффициенты c_k: карта k имеет значение c_k · xᵏ (k с нуля). */
    coefficients: number[];
    /** Из чего игрок выбирает x. Один вариант — значит выбора нет. */
    xOptions: number[];
    corridorLo: number;
    corridorHi: number;
    targetLo: number;
    targetHi: number;
}

/** Запас, на который суммы обязаны отстоять от любой границы. */
export const SAFE_MARGIN = 1e-6;

export interface Plan {
    x: number;
    /** Значения карт при этом x. */
    values: number[];
    solvable: boolean;
    /** Минимум карт, которым можно попасть в цель; null, если нельзя. */
    par: number | null;
    /** Размеры всех выигрышных наборов — по ним видно, достижимы ли 2★. */
    winningSizes: number[];
    /** Есть ли выигрышный набор, который разваливается при жадном порядке. */
    orderMatters: boolean;
}

export interface DeckLevel extends DeckSpec {
    plans: Plan[];
    /** Наименьший пар среди решаемых x. */
    par: number;
}

export const valuesFor = (spec: DeckSpec, x: number): number[] =>
    spec.coefficients.map((c, k) => c * Math.pow(x, k));

/** Печать значения карты: три знака, запятая, типографский минус. */
export const formatValue = (v: number): string => {
    const rounded = Math.round(v * 1000) / 1000;
    const body = Math.abs(rounded).toFixed(3).replace('.', ',');
    return rounded < 0 ? `−${body}` : `+${body}`;
};

/** Печать суммы: без обязательного плюса. */
export const formatSum = (v: number): string => {
    const rounded = Math.round(v * 1000) / 1000;
    const body = Math.abs(rounded).toFixed(3).replace('.', ',');
    return rounded < 0 ? `−${body}` : body;
};

const inCorridor = (spec: DeckSpec, sum: number): boolean =>
    sum >= spec.corridorLo && sum <= spec.corridorHi;

const inTarget = (spec: DeckSpec, sum: number): boolean =>
    sum >= spec.targetLo && sum <= spec.targetHi;

/** Сумма подмножества, заданного битовой маской. */
const sumOfMask = (values: number[], mask: number): number => {
    let sum = 0;
    for (let i = 0; i < values.length; i++) if (mask & (1 << i)) sum += values[i];
    return sum;
};

const popcount = (mask: number): number => {
    let n = 0;
    for (let m = mask; m; m >>= 1) n += m & 1;
    return n;
};

/**
 * Можно ли выложить это подмножество в каком-нибудь порядке, ни разу не выйдя
 * из коридора. Разбор по последней карте: сумма после полного набора одна и та
 * же независимо от порядка, поэтому достаточно, чтобы она лежала в коридоре и
 * чтобы набор без какой-то одной карты уже был достижим.
 */
export const reachableMasks = (spec: DeckSpec, values: number[]): boolean[] => {
    const n = values.length;
    const total = 1 << n;
    const reachable = new Array<boolean>(total).fill(false);
    reachable[0] = inCorridor(spec, 0);
    for (let mask = 1; mask < total; mask++) {
        if (!inCorridor(spec, sumOfMask(values, mask))) continue;
        for (let i = 0; i < n; i++) {
            if ((mask & (1 << i)) && reachable[mask ^ (1 << i)]) {
                reachable[mask] = true;
                break;
            }
        }
    }
    return reachable;
};

/** Проходит ли конкретный порядок карт по коридору. */
export const orderFeasible = (spec: DeckSpec, order: number[]): boolean => {
    let sum = 0;
    if (!inCorridor(spec, sum)) return false;
    for (const v of order) {
        sum += v;
        if (!inCorridor(spec, sum)) return false;
    }
    return true;
};

const planFor = (spec: DeckSpec, x: number): Plan => {
    const values = valuesFor(spec, x);
    const reachable = reachableMasks(spec, values);

    let par: number | null = null;
    let bestMask = -1;
    const sizes = new Set<number>();
    for (let mask = 1; mask < reachable.length; mask++) {
        if (!reachable[mask]) continue;
        if (!inTarget(spec, sumOfMask(values, mask))) continue;
        const size = popcount(mask);
        sizes.add(size);
        if (par === null || size < par) {
            par = size;
            bestMask = mask;
        }
    }

    // Порядок решает, если оптимальный набор разваливается хотя бы при одном
    // из двух «очевидных» порядков — по возрастанию или по убыванию.
    let orderMatters = false;
    if (bestMask >= 0) {
        const chosen: number[] = [];
        for (let i = 0; i < values.length; i++) if (bestMask & (1 << i)) chosen.push(values[i]);
        const asc = [...chosen].sort((a, b) => a - b);
        const desc = [...chosen].sort((a, b) => b - a);
        orderMatters = !orderFeasible(spec, asc) || !orderFeasible(spec, desc);
    }

    return {
        x, values, solvable: par !== null, par,
        winningSizes: [...sizes].sort((a, b) => a - b),
        orderMatters,
    };
};

/** Собирает уровень, громко падая на нечестном. */
export const buildDeck = (spec: DeckSpec): DeckLevel => {
    if (spec.coefficients.length < 3 || spec.coefficients.length > 12) {
        throw new Error(`Уровень ${spec.level_id}: карт должно быть от 3 до 12`);
    }
    if (spec.xOptions.length === 0) {
        throw new Error(`Уровень ${spec.level_id}: не задано ни одного варианта x`);
    }
    if (spec.corridorLo > 0 || spec.corridorHi < 0) {
        throw new Error(`Уровень ${spec.level_id}: ноль должен лежать в коридоре — с него начинается забег`);
    }
    if (spec.targetLo > spec.targetHi) {
        throw new Error(`Уровень ${spec.level_id}: нижняя граница цели выше верхней`);
    }
    if (spec.targetLo < spec.corridorLo || spec.targetHi > spec.corridorHi) {
        throw new Error(`Уровень ${spec.level_id}: цель должна лежать внутри коридора`);
    }

    const plans = spec.xOptions.map((x) => planFor(spec, x));

    // Ни одна достижимая сумма не должна лежать на границе: иначе «вышли или
    // нет» становится вопросом точности, а не математики.
    for (const plan of plans) {
        const total = 1 << plan.values.length;
        for (let mask = 0; mask < total; mask++) {
            const sum = sumOfMask(plan.values, mask);
            for (const edge of [spec.corridorLo, spec.corridorHi, spec.targetLo, spec.targetHi]) {
                if (Math.abs(sum - edge) < SAFE_MARGIN) {
                    throw new Error(
                        `Уровень ${spec.level_id}: при x = ${plan.x} сумма ${sum} лежит вплотную к границе ${edge}`,
                    );
                }
            }
        }
    }

    const solvable = plans.filter((p) => p.solvable);
    if (solvable.length === 0) {
        throw new Error(`Уровень ${spec.level_id}: цель недостижима ни при одном x`);
    }

    const par = Math.min(...solvable.map((p) => p.par!));
    if (par < 2) {
        throw new Error(`Уровень ${spec.level_id}: цель берётся одной картой — задачи нет`);
    }

    // Две звезды должны быть достижимы, иначе шкала схлопывается в «три или
    // ничего» и промежуточный результат некуда поставить.
    const allSizes = new Set(solvable.flatMap((p) => p.winningSizes));
    if (!allSizes.has(par + 1)) {
        throw new Error(
            `Уровень ${spec.level_id}: нет выигрышного набора из ${par + 1} карт — оценка 2★ недостижима`,
        );
    }

    // Со второго тира выбор x обязан что-то значить: хотя бы один вариант
    // должен быть тупиковым, иначе слайдер декоративен.
    if (spec.tier >= 2 && spec.xOptions.length > 1 && solvable.length === plans.length) {
        throw new Error(`Уровень ${spec.level_id}: цель достижима при любом x — выбор параметра ничего не решает`);
    }

    // С третьего тира обязан появиться смысл у порядка — иначе игра снова
    // сводится к выбору набора, ровно к тому, на что жаловался роадмап.
    if (spec.tier >= 3 && !solvable.some((p) => p.orderMatters)) {
        throw new Error(`Уровень ${spec.level_id}: оптимальный набор проходит при любом очевидном порядке`);
    }

    return { ...spec, plans, par };
};

export const planFriendly = (level: DeckLevel, x: number): Plan =>
    level.plans.find((p) => p.x === x) ?? level.plans[0];
