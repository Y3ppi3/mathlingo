// src/games/limitReach/generator.ts
//
// Ядро игры «Дотянется ли» (роадмап series/limit-approach-idle, без idle).
//
// Роадмап предлагал idle-кликер: копишь ресурс, смотришь, как сумма упирается
// в потолок a/(1−r). Математика верная, но игровое действие — ждать: понимание
// предела не требуется для прогресса, оно лишь украшает его (см. раздел 6.1).
// Ожидание выброшено целиком. Осталось единственное решение, в котором предел
// РЕШАЕТ: дотянется ли генератор до цели вообще, и если да — за сколько шагов.
//
// Это же снимает вопрос 6 Q5 («чтобы расходящийся ряд не был строго лучше»)
// без выдуманной «нестабильности»: при r ≥ 1 потолка нет и цель берётся
// всегда, но с маленьким a — медленнее, чем сходящимся генератором с высоким
// потолком. Расходимость перестаёт быть бесплатной победой сама собой.
//
// Арифметика двойной точности, но результат от неё не зависит: уровень не
// соберётся, если потолок или какая-нибудь частичная сумма подходит к цели
// ближе, чем на SAFE_MARGIN.
//
// Никаких импортов React/DOM.

export interface GeneratorSpec {
    /** Подпись на карточке: «А», «Б», … */
    label: string;
    /** Первая выплата. */
    a: number;
    /** Во сколько раз меняется выплата за шаг. */
    r: number;
}

export interface Generator extends GeneratorSpec {
    /** Предел суммы; null, если ряд расходится (r ≥ 1). */
    ceiling: number | null;
    /** За сколько шагов берётся цель; null — не дотянется никогда. */
    steps: number | null;
}

export interface ReachSpec {
    level_id: string;
    title: string;
    tier: 1 | 2 | 3 | 4;
    story: string;
    target: number;
    /** Показывать ли потолок готовым. С третьего тира его считает игрок. */
    showCeiling: boolean;
    generators: GeneratorSpec[];
}

export interface ReachLevel extends ReachSpec {
    options: Generator[];
    /** Наименьшее число шагов среди дотянувшихся. */
    par: number;
    /** Индексы генераторов, берущих цель за par шагов. */
    best: number[];
}

/** Дальше этого не считаем: «дотянется за 500 шагов» — это не победа. */
export const MAX_STEPS = 200;

/** Запас, на который потолки и суммы обязаны отстоять от цели. */
export const SAFE_MARGIN = 1e-4;

/** Выплата на шаге n (нумерация с 1). */
export const payoutAt = (gen: GeneratorSpec, n: number): number => {
    if (n < 1) throw new RangeError('Шаги нумеруются с первого');
    return gen.a * Math.pow(gen.r, n - 1);
};

/** Накоплено после n шагов — частичная сумма геометрического ряда. */
export const totalAfter = (gen: GeneratorSpec, n: number): number => {
    if (n < 0) throw new RangeError('Число шагов не может быть отрицательным');
    if (Math.abs(gen.r - 1) < 1e-12) return gen.a * n;
    return (gen.a * (1 - Math.pow(gen.r, n))) / (1 - gen.r);
};

/** Потолок суммы; null — ряд расходится и потолка нет. */
export const ceilingOf = (gen: GeneratorSpec): number | null =>
    gen.r >= 1 ? null : gen.a / (1 - gen.r);

/**
 * За сколько шагов сумма дотянется до цели. null — никогда: у сходящегося
 * ряда потолок ниже цели, и это видно ДО первого шага.
 */
export const stepsToReach = (gen: GeneratorSpec, target: number): number | null => {
    const ceiling = ceilingOf(gen);
    if (ceiling !== null && ceiling <= target) return null;
    for (let n = 1; n <= MAX_STEPS; n++) {
        if (totalAfter(gen, n) >= target) return n;
    }
    return null;
};

/** Печать числа: запятая, до трёх знаков, без хвостовых нулей. */
export const formatNumber = (x: number): string => {
    const rounded = Math.round(x * 1000) / 1000;
    return String(rounded).replace('.', ',');
};

export const describeCeiling = (gen: Generator): string =>
    gen.ceiling === null ? 'без потолка' : formatNumber(gen.ceiling);

/**
 * Фраза целиком — чтобы не выходило «потолок без потолка»: у расходящегося
 * ряда слово «потолок» уже внутри.
 */
export const ceilingPhrase = (gen: Generator): string =>
    gen.ceiling === null ? 'без потолка' : `потолок ${formatNumber(gen.ceiling)}`;

/** Склонение «шаг» по-русски: 1 шаг, 22 шага, 11 шагов. */
export const stepsWord = (n: number): string => {
    const mod100 = Math.abs(n) % 100;
    if (mod100 >= 11 && mod100 <= 14) return 'шагов';
    const mod10 = mod100 % 10;
    if (mod10 === 1) return 'шаг';
    if (mod10 >= 2 && mod10 <= 4) return 'шага';
    return 'шагов';
};

/** «22 шага», «29 шагов», «1 шаг». */
export const stepsPhrase = (n: number): string => `${n} ${stepsWord(n)}`;

/** Собирает уровень, громко падая на нечестном. */
export const buildReach = (spec: ReachSpec): ReachLevel => {
    if (spec.generators.length < 2 || spec.generators.length > 6) {
        throw new Error(`Уровень ${spec.level_id}: генераторов должно быть от 2 до 6`);
    }
    if (!(spec.target > 0)) {
        throw new Error(`Уровень ${spec.level_id}: цель должна быть положительной`);
    }
    if (new Set(spec.generators.map((g) => g.label)).size !== spec.generators.length) {
        throw new Error(`Уровень ${spec.level_id}: подписи генераторов повторяются`);
    }

    const options: Generator[] = spec.generators.map((g) => {
        if (!(g.a > 0)) throw new Error(`Уровень ${spec.level_id}: у ${g.label} первая выплата не положительна`);
        if (!(g.r > 0)) throw new Error(`Уровень ${spec.level_id}: у ${g.label} множитель не положителен`);

        const ceiling = ceilingOf(g);
        if (ceiling !== null && Math.abs(ceiling - spec.target) < SAFE_MARGIN) {
            throw new Error(
                `Уровень ${spec.level_id}: потолок ${g.label} совпал с целью — «дотянется или нет» стало вопросом точности`,
            );
        }
        // Ни одна сумма не должна лечь на цель: иначе номер шага зависит от
        // последнего бита, а не от математики.
        for (let n = 1; n <= MAX_STEPS; n++) {
            const total = totalAfter(g, n);
            if (Math.abs(total - spec.target) < SAFE_MARGIN) {
                throw new Error(
                    `Уровень ${spec.level_id}: у ${g.label} сумма на шаге ${n} легла вплотную к цели`,
                );
            }
            if (ceiling !== null && total > ceiling) break;
        }

        return { ...g, ceiling, steps: stepsToReach(g, spec.target) };
    });

    const reaching = options.filter((o) => o.steps !== null);
    if (reaching.length === 0) {
        throw new Error(`Уровень ${spec.level_id}: цель не берётся ни одним генератором`);
    }

    const par = Math.min(...reaching.map((o) => o.steps!));
    const best = options.map((o, i) => (o.steps === par ? i : -1)).filter((i) => i >= 0);

    if (spec.tier >= 2) {
        // Ловушка обязана быть: хотя бы один генератор не дотягивается вовсе,
        // иначе сравнивать потолки незачем.
        if (!options.some((o) => o.steps === null)) {
            throw new Error(`Уровень ${spec.level_id}: дотягиваются все — потолок сравнивать незачем`);
        }
        // И «бери самого щедрого» не должно работать.
        const richest = options.reduce((acc, o, i) => (o.a > options[acc].a ? i : acc), 0);
        if (best.includes(richest)) {
            throw new Error(
                `Уровень ${spec.level_id}: выигрывает генератор с наибольшей первой выплатой — считать нечего`,
            );
        }
        // Ответ должен быть один: иначе «правильных» несколько и разбор мутный.
        if (best.length !== 1) {
            throw new Error(`Уровень ${spec.level_id}: генераторов с минимальным числом шагов ${best.length}, нужен один`);
        }
        // Второе место должно существовать — иначе оценка 2★ недостижима.
        if (reaching.length < 2) {
            throw new Error(`Уровень ${spec.level_id}: дотягивается только один генератор — оценка 2★ недостижима`);
        }
    }

    return { ...spec, options, par, best };
};

/**
 * Место генератора среди дотянувшихся: 0 — лучший, 1 — второй и так далее;
 * null — не дотянулся вовсе. По нему и считаются звёзды.
 */
export const rankOf = (level: ReachLevel, index: number): number | null => {
    const picked = level.options[index];
    if (picked.steps === null) return null;
    const faster = level.options.filter((o) => o.steps !== null && o.steps! < picked.steps!).length;
    return faster;
};
