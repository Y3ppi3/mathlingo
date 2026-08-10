// src/games/velocityRun/track.ts
//
// Ядро «Скорости на кончиках пальцев». Игрок задаёт СКОРОСТЬ на каждой
// секунде маршрута — то есть прямо задаёт производную, — а игра рисует
// график пути: ломаную, наклон каждого звена которой и есть заданная
// скорость. Вся тема игры в этой связке: меняешь f', видишь, что стало с f.
//
// Роадмап предлагал рисование пальцем; вместо него — дискретные участки
// (решение раздела 6.1). Поэтому и проверка тут точная, на целых числах:
// никакого сглаживания сплайнов и дрожащих производных.
//
// Ограничения трёх видов и одно глобальное:
//   радар      — читает СКОРОСТЬ участка (f' в точке);
//   клиент     — читает ПУТЬ на конце участка (значение f, сумма скоростей);
//   наледь     — скорость меняется не более чем на 1 за секунду (намёк на f'');
//   коридор    — путь не выходит за [0, maxPath] ни в один момент.
//
// Никаких импортов React/DOM.

/** Радар: на участке `at` скорость обязана попасть в [lo, hi]. */
export interface Radar {
    at: number;
    lo: number;
    hi: number;
    label: string;
}

/** Клиент: к концу участка `at` пройденный путь обязан быть ровно `path`. */
export interface Checkpoint {
    at: number;
    path: number;
    label: string;
}

export interface TrackSpec {
    level_id: string;
    title: string;
    tier: number;
    /** Одно предложение о том, что за маршрут — показывается над графиком. */
    story: string;
    /** Число участков (секунд) маршрута. */
    segments: number;
    /** Палитра доступных скоростей, строго по возрастанию. */
    speeds: number[];
    /** Путь, на котором обязан оказаться курьер в конце маршрута. */
    finish: number;
    /** Верхняя граница коридора: дальше этой отметки заезжать нельзя. */
    maxPath: number;
    radars: Radar[];
    checkpoints: Checkpoint[];
    /** Номера участков (1-based) с наледью. */
    smooth: number[];
}

export interface Track extends TrackSpec {
    /** Единственный профиль скоростей, проходящий все ограничения. */
    solution: number[];
    /** Эталонное число нажатий ▲/▼ от стартового профиля до решения. */
    par: number;
}

export type ViolationKind = 'radar' | 'checkpoint' | 'corridor' | 'smooth' | 'finish';

export interface Violation {
    kind: ViolationKind;
    /** Участок, на котором всё разошлось (1-based); для финиша — последний. */
    at: number;
    message: string;
}

/** Наледь: за секунду скорость меняется не больше чем на столько. */
export const MAX_SMOOTH_STEP = 1;

/** Скорость до старта: курьер стоит на месте, отсюда считается наледь на 1-м участке. */
const START_SPEED = 0;

/**
 * Пройденный путь на конце каждого участка, начиная с нуля.
 * Длина результата — segments + 1, series[0] === 0.
 */
export const pathSeries = (profile: readonly number[]): number[] => {
    const series = [0];
    let path = 0;
    for (const speed of profile) {
        path += speed;
        series.push(path);
    }
    return series;
};

const byAt = <T extends { at: number }>(items: readonly T[]): Map<number, T> =>
    new Map(items.map((item) => [item.at, item]));

/**
 * Все нарушения профиля, по порядку движения. Первое из них — то место, где
 * заезд обрывается: до него курьер доехал, дальше нет.
 */
export const checkProfile = (spec: TrackSpec, profile: readonly number[]): Violation[] => {
    const radars = byAt(spec.radars);
    const clients = byAt(spec.checkpoints);
    const icy = new Set(spec.smooth);
    const series = pathSeries(profile);
    const found: Violation[] = [];

    for (let i = 1; i <= spec.segments; i += 1) {
        const speed = profile[i - 1];
        const previous = i === 1 ? START_SPEED : profile[i - 2];
        const path = series[i];

        const radar = radars.get(i);
        if (radar && (speed < radar.lo || speed > radar.hi)) {
            found.push({
                kind: 'radar',
                at: i,
                message:
                    radar.lo === radar.hi
                        ? `${radar.label}: здесь скорость ровно ${radar.lo}, а у вас ${speed}.`
                        : `${radar.label}: разрешено от ${radar.lo} до ${radar.hi}, а у вас ${speed}.`,
            });
        }

        if (icy.has(i) && Math.abs(speed - previous) > MAX_SMOOTH_STEP) {
            found.push({
                kind: 'smooth',
                at: i,
                message: `Наледь на ${i}-й секунде: скорость меняется не больше чем на ${MAX_SMOOTH_STEP}, а вы прыгнули с ${previous} на ${speed}.`,
            });
        }

        if (path < 0) {
            found.push({
                kind: 'corridor',
                at: i,
                message: `На ${i}-й секунде путь уходит в минус (${path}) — дальше старта пятиться некуда.`,
            });
        } else if (path > spec.maxPath) {
            found.push({
                kind: 'corridor',
                at: i,
                message: `На ${i}-й секунде вы на отметке ${path}, а дорога кончается на ${spec.maxPath}.`,
            });
        }

        const client = clients.get(i);
        if (client && path !== client.path) {
            found.push({
                kind: 'checkpoint',
                at: i,
                message: `${client.label} ждёт на отметке ${client.path} ровно на ${i}-й секунде, а вы там на ${path}.`,
            });
        }
    }

    const finalPath = series[spec.segments];
    if (finalPath !== spec.finish) {
        found.push({
            kind: 'finish',
            at: spec.segments,
            message: `Склад на отметке ${spec.finish}, а маршрут заканчивается на ${finalPath}.`,
        });
    }

    return found;
};

export const isSolved = (spec: TrackSpec, profile: readonly number[]): boolean =>
    checkProfile(spec, profile).length === 0;

/**
 * Профиль, с которого начинается уровень: везде стоим. Если нуля в палитре
 * нет — минимальная скорость.
 */
export const defaultProfile = (spec: TrackSpec): number[] => {
    const idle = spec.speeds.includes(0) ? 0 : Math.min(...spec.speeds);
    return Array.from({ length: spec.segments }, () => idle);
};

/** Позиция скорости в палитре — ход ▲/▼ сдвигает ровно на единицу. */
export const speedIndex = (spec: TrackSpec, speed: number): number => spec.speeds.indexOf(speed);

/**
 * Эталон ходов: сумма расстояний по палитре от стартового профиля до решения.
 * Меньше сделать физически нельзя, поэтому три звезды — честная планка.
 */
export const parFor = (spec: TrackSpec, solution: readonly number[]): number => {
    const start = defaultProfile(spec);
    return solution.reduce(
        (total, speed, i) => total + Math.abs(speedIndex(spec, speed) - speedIndex(spec, start[i])),
        0,
    );
};

/**
 * Перебор профилей с отсечениями. Останавливается, как только найдено `limit`
 * решений: нам нужно лишь отличить «нет решений» / «ровно одно» / «больше».
 */
const solutionsOf = (spec: TrackSpec, limit: number): number[][] => {
    const radars = byAt(spec.radars);
    const clients = byAt(spec.checkpoints);
    const icy = new Set(spec.smooth);
    const slowest = Math.min(...spec.speeds);
    const fastest = Math.max(...spec.speeds);

    const found: number[][] = [];
    const profile: number[] = new Array(spec.segments).fill(0);

    const walk = (index: number, path: number, previous: number) => {
        if (found.length >= limit) return;
        if (index > spec.segments) {
            if (path === spec.finish) found.push([...profile]);
            return;
        }

        const radar = radars.get(index);
        const client = clients.get(index);
        const left = spec.segments - index;

        for (const speed of spec.speeds) {
            if (radar && (speed < radar.lo || speed > radar.hi)) continue;
            if (icy.has(index) && Math.abs(speed - previous) > MAX_SMOOTH_STEP) continue;

            const next = path + speed;
            if (next < 0 || next > spec.maxPath) continue;
            if (client && next !== client.path) continue;
            // До финиша осталось `left` участков — если даже на максимуме не
            // дотянуть (или на минимуме не сбросить), ветку можно не смотреть.
            if (next + fastest * left < spec.finish) continue;
            if (next + slowest * left > spec.finish) continue;

            profile[index - 1] = speed;
            walk(index + 1, next, speed);
            if (found.length >= limit) return;
        }
    };

    walk(1, 0, START_SPEED);
    return found;
};

export const countSolutions = (spec: TrackSpec, limit = 2): number =>
    solutionsOf(spec, limit).length;

/**
 * Собрать уровень. Требование ровно одного решения — не педантизм: если
 * профилей несколько, «подумать» вырождается в «потыкать», и эталон ходов
 * перестаёт что-либо значить. Урок «Взлома: Эшелон» — par должен быть честным.
 */
export const buildTrack = (spec: TrackSpec): Track => {
    if (spec.speeds.length < 2) {
        throw new Error(`Маршрут «${spec.title}» (${spec.level_id}): в палитре меньше двух скоростей.`);
    }
    const sorted = [...spec.speeds].every((v, i, all) => i === 0 || all[i - 1] < v);
    if (!sorted) {
        throw new Error(`Маршрут «${spec.title}» (${spec.level_id}): палитра скоростей не отсортирована по возрастанию.`);
    }

    const found = solutionsOf(spec, 2);
    if (found.length === 0) {
        throw new Error(`Маршрут «${spec.title}» (${spec.level_id}): ни один профиль скоростей не проходит все ограничения.`);
    }
    if (found.length > 1) {
        throw new Error(`Маршрут «${spec.title}» (${spec.level_id}): решений больше одного — маршрут можно подобрать, а не решить.`);
    }

    const solution = found[0];
    if (isSolved(spec, defaultProfile(spec))) {
        throw new Error(`Маршрут «${spec.title}» (${spec.level_id}): стартовый профиль уже верный — играть нечего.`);
    }

    return { ...spec, solution, par: parFor(spec, solution) };
};
