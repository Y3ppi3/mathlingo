// src/games/brakeLine/track.ts
//
// Ядро игры «Тормози по касательной» (роадмап derivatives/tangent-brake-racing).
//
// Роадмап признавал в разделе 6 Q5, что «идеальная тормозная кривая» не
// выведена и, возможно, потребует ручной калибровки по тирам. Это и было
// блокером: во всех играх проекта эталон вычисляется, а не подбирается, иначе
// звёзды нечем объяснить. Здесь эталон выводится точно — и вот как.
//
// Скорость целая, разгон за участок не больше accelUp, сброс — не больше
// brakeDown. Тогда максимально допустимая скорость на участке считается
// ОБРАТНЫМ проходом:
//     allowed[i] = min(limit[i], allowed[i+1] + brakeDown)
// то есть «на сколько бы я ни разогнался, к следующему повороту обязан
// успеть сбросить». Прямой проход добирает разгон:
//     v[i] = min(allowed[i], v[i−1] + accelUp)
// Это и есть та самая идеальная тормозная кривая, только выведенная, а не
// нарисованная на глаз. Тест сверяет её с полным перебором по состояниям.
//
// Пределы скорости не выдуманы: они СЧИТАЮТСЯ из профиля трассы по второй
// разности — чем круче меняется наклон, тем ниже разрешённая скорость. Так
// связь с производными остаётся настоящей, а не декоративной.
//
// Никаких импортов React/DOM.

export interface TrackSpec {
    level_id: string;
    title: string;
    tier: 1 | 2 | 3 | 4;
    story: string;
    /** Профиль трассы: высота в узлах. Участков на один меньше. */
    profile: number[];
    /** Скорость на прямой, без поворотов. */
    maxSpeed: number;
    /** Насколько кривизна режет скорость. */
    curvaturePenalty: number;
    startSpeed: number;
    accelUp: number;
    brakeDown: number;
}

export interface Track extends TrackSpec {
    segments: number;
    /** Предел скорости на каждом участке — выведен из профиля. */
    limits: number[];
    /** Верхняя граница из обратного прохода: «успеть сбросить к повороту». */
    allowed: number[];
    /** Оптимальный план скоростей. */
    optimal: number[];
    /** Максимально возможная сумма скоростей. */
    par: number;
}

/**
 * Кривизна участка i — модуль второй разности профиля. Для крайних участков
 * соседа не хватает, там считаем ноль: край трассы прямой.
 */
export const curvatureAt = (profile: number[], segment: number): number => {
    const i = segment;
    if (i + 2 >= profile.length) return 0;
    return Math.abs(profile[i + 2] - 2 * profile[i + 1] + profile[i]);
};

/** Предел скорости на участке: чем круче поворот, тем ниже. */
export const limitAt = (spec: TrackSpec, segment: number): number =>
    Math.max(1, spec.maxSpeed - spec.curvaturePenalty * curvatureAt(spec.profile, segment));

/** Обратный проход: до какой скорости вообще можно разгоняться на участке. */
export const allowedSpeeds = (limits: number[], brakeDown: number): number[] => {
    const n = limits.length;
    const allowed = new Array<number>(n);
    allowed[n - 1] = limits[n - 1];
    for (let i = n - 2; i >= 0; i--) {
        allowed[i] = Math.min(limits[i], allowed[i + 1] + brakeDown);
    }
    return allowed;
};

/** Прямой проход: разгоняемся, насколько позволяют обратный проход и accelUp. */
export const optimalPlan = (spec: TrackSpec, limits: number[]): number[] => {
    const allowed = allowedSpeeds(limits, spec.brakeDown);
    const plan: number[] = [];
    let prev = spec.startSpeed;
    for (let i = 0; i < limits.length; i++) {
        const v = Math.min(allowed[i], prev + spec.accelUp);
        plan.push(v);
        prev = v;
    }
    return plan;
};

/** Проверка плана: пределы, разгон, торможение, минимальная скорость. */
export interface PlanProblem {
    segment: number;
    kind: 'limit' | 'accel' | 'brake' | 'stopped';
    message: string;
}

/** Что нужно проверке плана — подходит и для пробного фрагмента из двух участков. */
export type PlanRules = Pick<Track, 'segments' | 'limits' | 'startSpeed' | 'accelUp' | 'brakeDown'>;

export const planProblems = (track: PlanRules, plan: number[]): PlanProblem[] => {
    const out: PlanProblem[] = [];
    let prev = track.startSpeed;
    for (let i = 0; i < track.segments; i++) {
        const v = plan[i];
        if (v < 1) {
            out.push({ segment: i, kind: 'stopped', message: 'машина остановилась' });
        } else if (v > track.limits[i]) {
            out.push({
                segment: i, kind: 'limit',
                message: `скорость ${v} выше предела ${track.limits[i]} — вылет с трассы`,
            });
        } else if (v - prev > track.accelUp) {
            out.push({
                segment: i, kind: 'accel',
                message: `разгон с ${prev} до ${v} — больше, чем +${track.accelUp} за участок`,
            });
        } else if (prev - v > track.brakeDown) {
            out.push({
                segment: i, kind: 'brake',
                message: `сброс с ${prev} до ${v} — больше, чем −${track.brakeDown} за участок`,
            });
        }
        prev = v;
    }
    return out;
};

export const scoreOf = (plan: number[]): number => plan.reduce((a, v) => a + v, 0);

/** Собирает трассу, громко падая на нечестном. */
export const buildTrack = (spec: TrackSpec): Track => {
    if (spec.profile.length < 7 || spec.profile.length > 17) {
        throw new Error(`Трасса ${spec.level_id}: профиль должен иметь от 7 до 17 узлов`);
    }
    if (spec.profile.some((x) => !Number.isFinite(x))) {
        throw new Error(`Трасса ${spec.level_id}: профиль должен быть числовым`);
    }
    if (spec.accelUp < 1 || spec.brakeDown < 1 || spec.startSpeed < 1 || spec.maxSpeed < 2) {
        throw new Error(`Трасса ${spec.level_id}: параметры машины должны быть положительными`);
    }

    const segments = spec.profile.length - 1;
    const limits = Array.from({ length: segments }, (_, i) => limitAt(spec, i));
    if (limits.some((l) => !Number.isInteger(l))) {
        throw new Error(`Трасса ${spec.level_id}: пределы скорости должны быть целыми — поправьте штраф за кривизну`);
    }

    const allowed = allowedSpeeds(limits, spec.brakeDown);
    const optimal = optimalPlan(spec, limits);
    const par = scoreOf(optimal);

    const draft: Track = { ...spec, segments, limits, allowed, optimal, par };
    const problems = planProblems(draft, optimal);
    if (problems.length > 0) {
        throw new Error(
            `Трасса ${spec.level_id}: собственный оптимум нарушает правила (${problems[0].message})`,
        );
    }

    if (spec.tier >= 2) {
        // Тормозить надо ЗАРАНЕЕ: обратный проход обязан где-то опустить
        // потолок ниже предела участка. Иначе достаточно ехать «по знакам».
        const brakesEarly = allowed.some((a, i) => a < limits[i]);
        if (!brakesEarly) {
            throw new Error(
                `Трасса ${spec.level_id}: ни на одном участке не нужно тормозить заранее — задачи нет`,
            );
        }
        // И оптимум не должен совпадать с «еду по пределам».
        const naive = scoreOf(limits);
        if (par >= naive) {
            throw new Error(`Трасса ${spec.level_id}: оптимум равен сумме пределов — торможение ни на что не влияет`);
        }
    }

    return draft;
};
