// src/games/exposureFrame/frame.ts
//
// Ядро игры «Выдержка» (роадмап integrals/exposure-timing, без реального
// времени). Третье отношение к определённому интегралу, которого у нас ещё не
// было: функция и целевое значение известны, а НЕИЗВЕСТНЫ ПРЕДЕЛЫ.
//   · «Вилка дождя» — известно всё кроме значения (его зажимают);
//   · «Щит интегратора» — известна цель, подынтегральный график строит игрок;
//   · здесь — ∫ от a до b известен, найти a и b.
//
// Яркость b(t) задана целыми в узлах-минутах и линейна между ними, поэтому
// точная площадь окна — это в точности сумма трапеций. Считаем её в УДВОЕННЫХ
// единицах (сумма b_i + b_{i+1}), и тогда всё арифметическое — целые: никакого
// float, никакой зависимости результата от порядка сложения.
//
// Пар уровня — самая короткая выдержка, попадающая в диапазон. Он вычисляется
// перебором всех окон, а не подбирается руками: иначе «оптимум» разъезжается с
// игрой при первой же правке яркости.
//
// Никаких импортов React/DOM.

export interface FrameSpec {
    level_id: string;
    title: string;
    tier: 1 | 2 | 3;
    story: string;
    /** Яркость в узлах-минутах, целые ≥ 0. Длина = minutes + 1. */
    brightness: number[];
    /** Границы целевой экспозиции (площади). Допускаются половинки. */
    targetLo: number;
    targetHi: number;
}

/** Окно затвора: открыли на минуте open, закрыли на close. */
export interface Window {
    open: number;
    close: number;
}

export interface Frame extends FrameSpec {
    minutes: number;
    /** Целевой диапазон в удвоенных единицах — в них и считается площадь. */
    lo2: number;
    hi2: number;
    /** Пар: минимальная выдержка, попадающая в диапазон. */
    par: number;
    /** Самая длинная выдержка в диапазоне: доказывает, что гольф не вырожден. */
    longest: number;
    /** Все окна длины par, попадающие в диапазон — для разбора. */
    best: Window[];
}

/** Площадь окна в УДВОЕННЫХ единицах: сумма трапеций, всегда целое. */
export const exposure2 = (brightness: number[], open: number, close: number): number => {
    if (open < 0 || close > brightness.length - 1) {
        throw new RangeError('Окно затвора выходит за пределы кадра');
    }
    if (close < open) throw new RangeError('Затвор нельзя закрыть раньше, чем открыть');
    let sum = 0;
    for (let i = open; i < close; i++) sum += brightness[i] + brightness[i + 1];
    return sum;
};

/** Та же площадь в обычных единицах — может быть с половиной. */
export const exposureOf = (brightness: number[], open: number, close: number): number =>
    exposure2(brightness, open, close) / 2;

/** Печать площади для игрока: половинки через запятую, как принято по-русски. */
export const formatUnits = (x2: number): string => {
    const whole = Math.trunc(x2 / 2);
    return x2 % 2 === 0 ? String(whole) : `${whole},5`;
};

export const windowLength = (w: Window): number => w.close - w.open;

/** Все окна (включая пустое нулевой длины), попадающие в диапазон. */
export const windowsInBand = (frame: Frame): Window[] => {
    const out: Window[] = [];
    for (let open = 0; open <= frame.minutes; open++) {
        for (let close = open; close <= frame.minutes; close++) {
            const e2 = exposure2(frame.brightness, open, close);
            if (e2 >= frame.lo2 && e2 <= frame.hi2) out.push({ open, close });
        }
    }
    return out;
};

export const inBand = (frame: Frame, w: Window): boolean => {
    const e2 = exposure2(frame.brightness, w.open, w.close);
    return e2 >= frame.lo2 && e2 <= frame.hi2;
};

/**
 * Собирает уровень, попутно проверяя, что он честный. Падает громко: кадр без
 * решения или с решением «снимаю с самого начала» — это не уровень.
 */
export const buildFrame = (spec: FrameSpec): Frame => {
    const b = spec.brightness;
    if (!Array.isArray(b) || b.length < 3) {
        throw new Error(`Уровень ${spec.level_id}: яркость должна быть задана хотя бы в трёх узлах`);
    }
    if (b.some((x) => !Number.isInteger(x) || x < 0)) {
        throw new Error(`Уровень ${spec.level_id}: яркость должна быть целой и неотрицательной`);
    }
    if (spec.targetLo > spec.targetHi) {
        throw new Error(`Уровень ${spec.level_id}: нижняя граница цели выше верхней`);
    }
    const lo2 = spec.targetLo * 2;
    const hi2 = spec.targetHi * 2;
    if (!Number.isInteger(lo2) || !Number.isInteger(hi2) || lo2 < 0) {
        throw new Error(`Уровень ${spec.level_id}: границы цели должны быть кратны половине`);
    }

    const minutes = b.length - 1;
    const draft: Frame = {
        ...spec, minutes, lo2, hi2, par: 0, longest: 0, best: [],
    };

    // Пустое окно даёт нулевую экспозицию: если ноль попал в цель, уровень
    // решается «не открывая затвор» — это не задача.
    if (lo2 <= 0) {
        throw new Error(`Уровень ${spec.level_id}: нулевая экспозиция попадает в цель`);
    }

    const fitting = windowsInBand(draft).filter((w) => windowLength(w) > 0);
    if (fitting.length === 0) {
        throw new Error(`Уровень ${spec.level_id}: ни одно окно не попадает в диапазон`);
    }

    const lengths = fitting.map(windowLength);
    const par = Math.min(...lengths);
    const longest = Math.max(...lengths);
    const best = fitting.filter((w) => windowLength(w) === par);

    // Гольф должен быть настоящим: если в диапазон попадают только окна одной
    // длины, «самое короткое» получается само собой и звёзды ничего не мерят.
    if (longest === par) {
        throw new Error(`Уровень ${spec.level_id}: все подходящие окна одной длины — гольфа нет`);
    }

    if (spec.tier >= 2) {
        if (par < 2) {
            throw new Error(`Уровень ${spec.level_id}: пар в одну минуту слишком мелок для тира ${spec.tier}`);
        }
        // Наивная стратегия «снимаю с начала» не должна выигрывать: иначе
        // читать график незачем.
        if (best.some((w) => w.open === 0)) {
            throw new Error(`Уровень ${spec.level_id}: оптимум начинается на нулевой минуте`);
        }
        if (new Set(b).size === 1) {
            throw new Error(`Уровень ${spec.level_id}: постоянная яркость, площадь пропорциональна времени`);
        }
    }

    // На старших уровнях оптимум единственный — иначе «самое яркое место»
    // находится несколькими способами и уровень читается по диагонали.
    if (spec.tier >= 3 && best.length !== 1) {
        throw new Error(`Уровень ${spec.level_id}: оптимальных окон ${best.length}, для тира 3 нужно ровно одно`);
    }

    return { ...draft, par, longest, best };
};
