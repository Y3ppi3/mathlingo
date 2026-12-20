// src/games/rainBracket/season.ts
//
// Ядро «Вилки дождя». Сезон — это скрытая интенсивность дождя w(t), от которой
// игрок видит только замеры в узлах сетки. Он строит ДВЕ суммы Римана: нижнюю
// и верхнюю. Цель — самая узкая вилка, внутри которой истина лежит ГАРАНТИРОВАННО.
//
// Ключевое правило, которому игра учит и которое здесь же проверяется:
// КРАЙНИЕ ЗАМЕРЫ УЧАСТКА ОГРАНИЧИВАЮТ ДОЖДЬ ТОЛЬКО ТАМ, ГДЕ ОН ВСЁ ВРЕМЯ
// УСИЛИВАЕТСЯ ИЛИ ВСЁ ВРЕМЯ СЛАБЕЕТ. Если внутри участка спрятан пик, сверху
// гарантирует одна лишь шкала дождемера; если спрятано затишье — снизу только
// ноль.
//
// Проверка вилки не смотрит на истинное число осадков, а смотрит, накрывает ли
// каждый выбранный уровень весь участок. Поэтому «подсмотреть ответ и сузить
// вилку под него» невозможно: узкая, но негарантированная вилка не засчитывается.
//
// Интенсивность задаётся целыми значениями по часам, а между часами меняется
// линейно. Тогда истинный интеграл — это в точности трапеции по часовой сетке,
// а минимум и максимум на участке достигаются в узлах: всё считается точно,
// без численного интегрирования и без зависимости от последнего бита float.
//
// Никаких импортов React/DOM.

export type SegmentShape = 'up' | 'down' | 'peak' | 'dip';

export interface SeasonSpec {
    level_id: string;
    title: string;
    tier: number;
    story: string;
    /** Длительность сезона, часов. */
    hours: number;
    /** Ширина участка между соседними замерами, часов. Чётная. */
    step: number;
    /** Интенсивность дождя по часам, мм/ч. Длина hours + 1, целые ≥ 0. */
    intensity: number[];
    /** Верхняя отметка дождемера: гарантированный потолок интенсивности. */
    ceiling: number;
    /** Сколько дополнительных замеров можно расставить за заход. */
    extras: number;
}

/** Кусок таймлайна, для которого игрок выбирает пару границ. */
export interface Piece {
    segment: number;
    from: number;
    to: number;
    /** Истинный минимум интенсивности на куске. */
    trueLo: number;
    /** Истинный максимум интенсивности на куске. */
    trueHi: number;
    /** Что доступно в качестве границы, по возрастанию. */
    options: number[];
}

export interface Segment {
    index: number;
    from: number;
    to: number;
    /** Час, в который встаёт дополнительный замер. */
    mid: number;
    shape: SegmentShape;
    /** Участок целиком — пока замер посередине не поставлен. */
    whole: Piece;
    /** Две половины — после замера посередине. */
    halves: [Piece, Piece];
}

export interface Season extends SeasonSpec {
    segments: Segment[];
    /** Истинное количество осадков за сезон, мм. */
    truth: number;
    /** Ширина самой узкой гарантированной вилки при лучшем расходе замеров. */
    par: number;
    /** Границы этой самой узкой вилки — показываем в разборе. */
    parLow: number;
    parHigh: number;
}

const sliceMin = (intensity: readonly number[], from: number, to: number): number => {
    let value = intensity[from];
    for (let h = from + 1; h <= to; h += 1) value = Math.min(value, intensity[h]);
    return value;
};

const sliceMax = (intensity: readonly number[], from: number, to: number): number => {
    let value = intensity[from];
    for (let h = from + 1; h <= to; h += 1) value = Math.max(value, intensity[h]);
    return value;
};

/**
 * Форма участка. Ровно один «поворот» и не больше: иначе подсказка вида
 * «внутри есть пик» перестала бы описывать участок целиком.
 */
export const classify = (intensity: readonly number[], from: number, to: number): SegmentShape => {
    const signs: number[] = [];
    for (let h = from; h < to; h += 1) {
        const delta = intensity[h + 1] - intensity[h];
        if (delta !== 0) signs.push(Math.sign(delta));
    }
    if (signs.length === 0) throw new Error(`участок ${from}–${to} ч ровный — читать на нём нечего`);

    let turns = 0;
    for (let i = 1; i < signs.length; i += 1) {
        if (signs[i] !== signs[i - 1]) turns += 1;
    }
    if (turns > 1) throw new Error(`участок ${from}–${to} ч меняет направление больше одного раза`);

    if (turns === 0) return signs[0] > 0 ? 'up' : 'down';
    return signs[0] > 0 ? 'peak' : 'dip';
};

/** Что игрок может взять в качестве границы на куске: ноль, свои замеры, потолок. */
export const optionsFor = (spec: SeasonSpec, from: number, to: number): number[] =>
    [...new Set([0, spec.intensity[from], spec.intensity[to], spec.ceiling])].sort((a, b) => a - b);

const makePiece = (spec: SeasonSpec, segment: number, from: number, to: number): Piece => ({
    segment,
    from,
    to,
    trueLo: sliceMin(spec.intensity, from, to),
    trueHi: sliceMax(spec.intensity, from, to),
    options: optionsFor(spec, from, to),
});

/** Самая высокая граница снизу, которая всё ещё гарантирована. */
export const tightestLow = (piece: Piece): number => {
    let best = piece.options[0];
    for (const option of piece.options) {
        if (option <= piece.trueLo && option > best) best = option;
    }
    return best;
};

/** Самая низкая граница сверху, которая всё ещё гарантирована. */
export const tightestHigh = (piece: Piece): number => {
    let best = piece.options[piece.options.length - 1];
    for (const option of piece.options) {
        if (option >= piece.trueHi && option < best) best = option;
    }
    return best;
};

export const pieceWidth = (piece: Piece, low: number, high: number): number =>
    (high - low) * (piece.to - piece.from);

/** Ширина куска при самых тесных гарантированных границах. */
export const tightWidth = (piece: Piece): number =>
    pieceWidth(piece, tightestLow(piece), tightestHigh(piece));

/**
 * Истинное количество осадков. Интенсивность между часами линейна, поэтому
 * трапеции по часовой сетке дают не приближение, а точное значение.
 */
export const trueIntegral = (intensity: readonly number[]): number => {
    let total = 0;
    for (let h = 0; h + 1 < intensity.length; h += 1) {
        total += (intensity[h] + intensity[h + 1]) / 2;
    }
    return total;
};

/**
 * Сборка сезона со всеми проверками честности. Падаем громко здесь, а не даём
 * игроку упереться в участок, у которого нет гарантированного ответа.
 */
export const buildSeason = (spec: SeasonSpec): Season => {
    const where = `Сезон «${spec.title}» (${spec.level_id})`;

    if (spec.step < 2 || spec.step % 2 !== 0) {
        throw new Error(`${where}: ширина участка ${spec.step} ч — нужна чётная и не меньше двух.`);
    }
    if (spec.hours % spec.step !== 0) {
        throw new Error(`${where}: ${spec.hours} ч не делятся на участки по ${spec.step} ч.`);
    }
    if (spec.intensity.length !== spec.hours + 1) {
        throw new Error(`${where}: замеров ${spec.intensity.length}, а часов ${spec.hours + 1}.`);
    }
    for (const value of spec.intensity) {
        if (!Number.isInteger(value) || value < 0) {
            throw new Error(`${where}: интенсивность ${value} — нужны целые неотрицательные.`);
        }
    }

    const peak = Math.max(...spec.intensity);
    if (spec.ceiling <= peak) {
        throw new Error(
            `${where}: шкала дождемера ${spec.ceiling} не выше самого сильного дождя (${peak}) — `
            + 'потолок перестал бы быть запасом.',
        );
    }

    const count = spec.hours / spec.step;
    if (spec.extras < 0 || spec.extras >= count) {
        throw new Error(`${where}: дополнительных замеров ${spec.extras} при ${count} участках — их нечем занять.`);
    }

    const segments: Segment[] = [];
    for (let index = 0; index < count; index += 1) {
        const from = index * spec.step;
        const to = from + spec.step;
        const mid = from + spec.step / 2;

        let shape: SegmentShape;
        try {
            shape = classify(spec.intensity, from, to);
        } catch (error) {
            throw new Error(`${where}: ${(error as Error).message}.`, { cause: error });
        }

        // Дополнительный замер должен реально спасать участок: обе половины
        // обязаны стать монотонными, иначе «разрежь и посмотри» не работает.
        const left = classify(spec.intensity, from, mid);
        const right = classify(spec.intensity, mid, to);
        if (left !== 'up' && left !== 'down') {
            throw new Error(`${where}: половина ${from}–${mid} ч не монотонна — замер посередине её не спасает.`);
        }
        if (right !== 'up' && right !== 'down') {
            throw new Error(`${where}: половина ${mid}–${to} ч не монотонна — замер посередине её не спасает.`);
        }
        if ((shape === 'peak' || shape === 'dip') && left === right) {
            throw new Error(`${where}: поворот на участке ${from}–${to} ч не попадает на ${mid}-й час.`);
        }

        const whole = makePiece(spec, index, from, to);
        const halves: [Piece, Piece] = [
            makePiece(spec, index, from, mid),
            makePiece(spec, index, mid, to),
        ];

        if (tightWidth(whole) <= 0) {
            throw new Error(`${where}: участок ${from}–${to} ч не даёт вилки вовсе.`);
        }
        if (tightWidth(halves[0]) + tightWidth(halves[1]) >= tightWidth(whole)) {
            throw new Error(`${where}: замер на участке ${from}–${to} ч вилку не сужает.`);
        }

        segments.push({ index, from, to, mid, shape, whole, halves });
    }

    // Лучший расход замеров: выигрыши по участкам независимы, поэтому жадный
    // выбор самых крупных — это и есть оптимум.
    const spend = new Set(
        segments
            .map((segment) => ({
                index: segment.index,
                gain: tightWidth(segment.whole) - tightWidth(segment.halves[0]) - tightWidth(segment.halves[1]),
            }))
            .sort((a, b) => b.gain - a.gain)
            .slice(0, spec.extras)
            .map((entry) => entry.index),
    );

    let parLow = 0;
    let parHigh = 0;
    for (const segment of segments) {
        const pieces = spend.has(segment.index) ? segment.halves : [segment.whole];
        for (const piece of pieces) {
            const span = piece.to - piece.from;
            parLow += tightestLow(piece) * span;
            parHigh += tightestHigh(piece) * span;
        }
    }
    const par = parHigh - parLow;

    const truth = trueIntegral(spec.intensity);
    if (!(parLow < truth && truth < parHigh)) {
        throw new Error(
            `${where}: истина ${truth} мм не лежит строго внутри лучшей вилки ${parLow}…${parHigh} мм.`,
        );
    }

    return { ...spec, segments, truth, par, parLow, parHigh };
};
