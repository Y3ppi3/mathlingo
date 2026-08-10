// src/games/windThrow/wind.ts
//
// Ядро игры «Метание по ветру» (роадмап integrals/wind-throw).
//
// Роадмап давал игроку силу и угол броска, а снос считал интегралом ветра по
// времени полёта. Беда в том, что время полёта — следствие силы и угла, поэтому
// интервал интегрирования игрок не выбирал, а получал побочно: угол
// подбирался пристрелкой (см. раздел 6.1). Угол выброшен. Осталось прямое:
// игрок выбирает МОМЕНТ броска и силу (она задаёт длительность полёта), а снос
// равен интегралу ветра по этому окну.
//
// Главное отличие от трёх других игр по интегралам: ветер ЗНАКОПЕРЕМЕННЫЙ.
// В «Вилке дождя», «Щите интегратора» и «Выдержке» площадь всегда
// положительная и только накапливается; здесь участки гасят друг друга, и
// попасть в цель «снос ровно ноль» — значит найти окно, где правый горб и
// левая яма равны по площади.
//
// Арифметика целая целиком: ветер целый в узлах, между узлами линеен, поэтому
// снос по целым границам — сумма трапеций, а в УДВОЕННЫХ единицах она всегда
// целая. Никакого float, никаких запасов на точность: «ровно ноль» здесь
// действительно ровно ноль.
//
// Никаких импортов React/DOM.

export interface Strength {
    /** Подпись на кнопке. */
    label: string;
    /** Сколько минут длится полёт. */
    duration: number;
}

export interface WindSpec {
    level_id: string;
    title: string;
    tier: 1 | 2 | 3 | 4;
    story: string;
    /** Скорость ветра в узлах-минутах; плюс — вправо, минус — влево. */
    wind: number[];
    strengths: Strength[];
    /** Требуемый снос в обычных единицах (может быть нулевым и отрицательным). */
    targetDrift: number;
}

export interface Shot {
    strength: number; // индекс в strengths
    launch: number;   // минута броска
    drift2: number;   // снос в удвоенных единицах
}

export interface WindLevel extends WindSpec {
    minutes: number;
    /** Цель в удвоенных единицах. */
    target2: number;
    /** Все возможные броски. */
    shots: Shot[];
    /** Броски, попадающие точно в цель. */
    exact: Shot[];
}

/** Снос за окно [from, to] в УДВОЕННЫХ единицах: сумма трапеций, целая. */
export const drift2 = (wind: number[], from: number, to: number): number => {
    if (from < 0 || to > wind.length - 1) throw new RangeError('Полёт выходит за пределы прогноза');
    if (to < from) throw new RangeError('Полёт не может закончиться раньше, чем начался');
    let sum = 0;
    for (let i = from; i < to; i++) sum += wind[i] + wind[i + 1];
    return sum;
};

/** Печать сноса: половинки через запятую, знак типографский. */
export const formatDrift = (x2: number): string => {
    const whole = Math.trunc(Math.abs(x2) / 2);
    const half = Math.abs(x2) % 2 === 1;
    const body = half ? `${whole},5` : `${whole}`;
    if (x2 === 0) return '0';
    return x2 < 0 ? `−${body}` : `+${body}`;
};

/** Насколько промахнулись, в удвоенных единицах. */
export const missOf = (level: WindLevel, shot: Shot): number =>
    Math.abs(shot.drift2 - level.target2);

/** Все броски, которые вообще помещаются в прогноз. */
export const allShots = (spec: WindSpec): Shot[] => {
    const minutes = spec.wind.length - 1;
    const out: Shot[] = [];
    spec.strengths.forEach((s, si) => {
        for (let launch = 0; launch + s.duration <= minutes; launch++) {
            out.push({ strength: si, launch, drift2: drift2(spec.wind, launch, launch + s.duration) });
        }
    });
    return out;
};

/**
 * Звёзды по промаху. Всё целое, поэтому «точно в цель» — это буквально ноль
 * промаха, а не попадание в окрестность.
 */
export const starsForMiss = (miss2: number): 0 | 1 | 2 | 3 => {
    if (miss2 === 0) return 3;
    if (miss2 <= 2) return 2; // промах не больше единицы сноса
    return miss2 <= 6 ? 1 : 0;
};

/** Собирает уровень, громко падая на нечестном. */
export const buildWind = (spec: WindSpec): WindLevel => {
    if (spec.wind.length < 5 || spec.wind.length > 16) {
        throw new Error(`Уровень ${spec.level_id}: прогноз должен покрывать от 4 до 15 минут`);
    }
    if (spec.wind.some((w) => !Number.isInteger(w))) {
        throw new Error(`Уровень ${spec.level_id}: скорость ветра должна быть целой`);
    }
    if (spec.strengths.length < 2 || spec.strengths.length > 4) {
        throw new Error(`Уровень ${spec.level_id}: сил броска должно быть от 2 до 4`);
    }
    if (!Number.isInteger(spec.targetDrift * 2)) {
        throw new Error(`Уровень ${spec.level_id}: цель должна быть кратна половине`);
    }

    const minutes = spec.wind.length - 1;
    for (const s of spec.strengths) {
        if (!Number.isInteger(s.duration) || s.duration < 1) {
            throw new Error(`Уровень ${spec.level_id}: длительность полёта «${s.label}» должна быть целой и положительной`);
        }
        if (s.duration > minutes) {
            throw new Error(`Уровень ${spec.level_id}: полёт «${s.label}» длиннее всего прогноза`);
        }
    }
    if (new Set(spec.strengths.map((s) => s.duration)).size !== spec.strengths.length) {
        throw new Error(`Уровень ${spec.level_id}: у двух сил одинаковая длительность полёта`);
    }

    const target2 = Math.round(spec.targetDrift * 2);
    const shots = allShots(spec);
    if (shots.length === 0) {
        throw new Error(`Уровень ${spec.level_id}: ни один бросок не помещается в прогноз`);
    }

    const exact = shots.filter((s) => s.drift2 === target2);
    if (exact.length === 0) {
        throw new Error(`Уровень ${spec.level_id}: цель недостижима — точного попадания нет`);
    }

    if (spec.tier >= 2) {
        // Бросок «сразу и посильнее» не должен оказаться ответом: иначе читать
        // прогноз незачем.
        const longest = spec.strengths.reduce((acc, s, i) => (s.duration > spec.strengths[acc].duration ? i : acc), 0);
        if (exact.some((s) => s.launch === 0 && s.strength === longest)) {
            throw new Error(`Уровень ${spec.level_id}: ответ — бросок с нулевой минуты самой большой силой`);
        }
        // Подходит не всё подряд: иначе попасть можно наугад.
        if (exact.length > Math.max(2, Math.floor(shots.length / 4))) {
            throw new Error(
                `Уровень ${spec.level_id}: точных попаданий ${exact.length} из ${shots.length} — слишком легко наугад`,
            );
        }
        // Должен существовать заметный промах — иначе шкала звёзд вырождена.
        if (!shots.some((s) => Math.abs(s.drift2 - target2) > 6)) {
            throw new Error(`Уровень ${spec.level_id}: промахнуться толком нельзя`);
        }
    }

    if (spec.tier >= 3 && exact.length !== 1) {
        throw new Error(`Уровень ${spec.level_id}: точных попаданий ${exact.length}, для тира 3 нужно ровно одно`);
    }

    return { ...spec, minutes, target2, shots, exact };
};
