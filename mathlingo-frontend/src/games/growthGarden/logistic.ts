// src/games/growthGarden/logistic.ts
//
// Ядро «Сада скоростей роста». Растение растёт по логистической кривой
//     g(t) = L / (1 + e^{-k (t - x0)}),
// у которой производная g'(t) = k·g·(1 − g/L) максимальна ровно при g = L/2.
//
// Отсюда единственное правило, которому игра учит и которое здесь же
// проверяется на каждом уровне: САМЫЙ БЫСТРЫЙ ДЕНЬ — ЭТО ДЕНЬ, В КОТОРЫЙ
// РАСТЕНИЕ ПРОХОДИТ ПОЛОВИНУ СВОЕЙ ПРЕДЕЛЬНОЙ ВЫСОТЫ. Если для какого-то
// набора параметров это перестанет быть правдой, сборка уровня упадёт.
//
// Дни целые, высоты округляются до сантиметров: игрок читает таблицу, а не
// float. Прирост за день d — это g(d) − g(d−1), то есть средняя скорость на
// отрезке [d−1, d]; она максимальна при d − 0.5 = x0. Поэтому x0 задаётся
// как bestDay − 0.5, и максимум прироста приходится ровно на bestDay.
//
// Никаких импортов React/DOM.

export interface PlantSpec {
    id: string;
    name: string;
    emoji: string;
    /** Предельная высота L, см. */
    limit: number;
    /** Крутизна k: чем больше, тем резче S-кривая. */
    steepness: number;
    /** День максимального прироста (он же — день прохождения L/2). */
    bestDay: number;
}

export interface Plant extends PlantSpec {
    totalDays: number;
    /** Высота на конец дня d, см. heights[d] определён для d = 0..totalDays. */
    heights: number[];
    /** Прирост за день d, см. increments[d] определён для d = 1..totalDays. */
    increments: number[];
}

/** Смещение кривой: максимум прироста приходится на bestDay. */
export const midpoint = (spec: PlantSpec): number => spec.bestDay - 0.5;

/** Половина предела — та самая высота, на которой рост максимален. */
export const halfLimit = (spec: PlantSpec): number => spec.limit / 2;

/** Точная (неокруглённая) высота на момент t. */
export const exactHeight = (spec: PlantSpec, t: number): number =>
    spec.limit / (1 + Math.exp(-spec.steepness * (t - midpoint(spec))));

/**
 * Высоты по дням, округлённые до сантиметра. heights[0] — момент посадки:
 * росток уже чуть проклюнулся, но обычно это ноль.
 */
export const heightSeries = (spec: PlantSpec, totalDays: number): number[] =>
    Array.from({ length: totalDays + 1 }, (_, day) => Math.round(exactHeight(spec, day)));

export const incrementSeries = (heights: readonly number[]): number[] =>
    heights.map((height, day) => (day === 0 ? 0 : height - heights[day - 1]));

/**
 * День максимального прироста по округлённым данным — то есть ровно то, что
 * игрок может вычитать из таблицы. Ничья означает, что уровень нечестен:
 * «правильных» ответов оказалось бы два.
 */
export const fastestDay = (increments: readonly number[]): number => {
    let best = 1;
    let ties = 0;
    for (let day = 1; day < increments.length; day += 1) {
        if (increments[day] > increments[best]) {
            best = day;
            ties = 0;
        } else if (day !== best && increments[day] === increments[best]) {
            ties += 1;
        }
    }
    if (ties > 0) throw new Error('ничья по максимальному приросту');
    return best;
};

/** Первый день, на конец которого растение достигло половины предела. */
export const halfCrossingDay = (spec: PlantSpec, heights: readonly number[]): number => {
    const half = halfLimit(spec);
    for (let day = 1; day < heights.length; day += 1) {
        if (heights[day] >= half) return day;
    }
    return heights.length - 1;
};

/**
 * Насколько точная высота близка к границе округления. Если какой-то день
 * попадает почти ровно на «.5», результат Math.round становится заложником
 * последнего бита Math.exp, и таблица могла бы отличаться на разных машинах.
 */
const roundingMargin = (spec: PlantSpec, totalDays: number): number => {
    let worst = Infinity;
    for (let day = 0; day <= totalDays; day += 1) {
        const exact = exactHeight(spec, day);
        worst = Math.min(worst, Math.abs(exact - Math.floor(exact) - 0.5));
    }
    return worst;
};

/** Насколько далеко граница округления должна быть от «.5». */
const MIN_ROUNDING_MARGIN = 1e-6;

/**
 * Собрать растение и проверить всё, на чём держится честность уровня.
 * Падаем громко при сборке, а не даём игроку упереться в задачу без ответа.
 */
export const buildPlant = (spec: PlantSpec, totalDays: number): Plant => {
    const where = `Растение «${spec.name}» (${spec.id})`;

    if (spec.bestDay < 1 || spec.bestDay > totalDays) {
        throw new Error(`${where}: день максимального роста ${spec.bestDay} вне отрезка 1..${totalDays}.`);
    }
    if (roundingMargin(spec, totalDays) < MIN_ROUNDING_MARGIN) {
        throw new Error(`${where}: высота одного из дней попадает на границу округления — таблица нестабильна.`);
    }

    const heights = heightSeries(spec, totalDays);
    const increments = incrementSeries(heights);

    let observed: number;
    try {
        observed = fastestDay(increments);
    } catch {
        throw new Error(`${where}: максимальный прирост делят несколько дней — верного ответа не существует.`);
    }
    if (observed !== spec.bestDay) {
        throw new Error(`${where}: максимальный прирост на дне ${observed}, а заявлен ${spec.bestDay}.`);
    }

    const crossing = halfCrossingDay(spec, heights);
    if (crossing !== spec.bestDay) {
        throw new Error(
            `${where}: половину предела (${halfLimit(spec)} см) растение проходит на ${crossing}-й день, `
            + `а быстрее всего растёт на ${spec.bestDay}-й — правило игры на этих параметрах не работает.`,
        );
    }

    return { ...spec, totalDays, heights, increments };
};
