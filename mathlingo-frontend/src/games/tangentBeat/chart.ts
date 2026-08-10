// src/games/tangentBeat/chart.ts
//
// Ядро игры «Тангенс на бите» (роадмап derivatives/tangent-rhythm).
//
// Два блокера роадмапа сняты по-разному.
//
// 1. АУДИО. Лицензионной музыки у проекта нет и не предвидится, поэтому бит
//    синтезируется на месте (короткий клик через Web Audio, см. компонент).
//    Прав это не требует.
// 2. РЕАКЦИЯ. Ритм-игра в реальном времени проверяет скорость руки, а не
//    понимание производной, — это и было главным возражением. Поэтому бит
//    здесь ЗАДАЁТ ТЕМП РАЗБОРА, а не проверяет рефлекс: игрок размечает чарт
//    заранее, а метроном проигрывает разметку и показывает попадания.
//
// Математика взята та, которой в проекте ещё не было. Чтение наклона само по
// себе уже занято («Скорость на кончиках пальцев» и «Сад скоростей роста»),
// а вот тир 3 роадмапа — точки, где производной НЕ СУЩЕСТВУЕТ, — свободен.
// Поэтому биты стоят в двух видах мест:
//   · в середине отрезка — наклон определён однозначно;
//   · в узле — слева и справа наклоны могут различаться, и тогда касательной
//     нет вовсе. А могут и совпасть: узел бывает «ложным изломом».
//
// График кусочно-линейный с целыми значениями в узлах, поэтому все наклоны
// целые и классификация точная — никакого float.
//
// Никаких импортов React/DOM.

export type Lane = 'steepUp' | 'up' | 'flat' | 'down' | 'steepDown' | 'kink';

export const LANES: Lane[] = ['steepUp', 'up', 'flat', 'down', 'steepDown', 'kink'];

export const LANE_TITLE: Record<Lane, string> = {
    steepUp: 'круто вверх',
    up: 'вверх',
    flat: 'плоско',
    down: 'вниз',
    steepDown: 'круто вниз',
    kink: 'излом',
};

export const LANE_ICON: Record<Lane, string> = {
    steepUp: '⇈', up: '↑', flat: '→', down: '↓', steepDown: '⇊', kink: '✕',
};

/** Бит стоит либо в середине отрезка, либо в узле графика. */
export interface Beat {
    kind: 'segment' | 'node';
    index: number;
}

export interface ChartSpec {
    level_id: string;
    title: string;
    tier: 1 | 2 | 3 | 4;
    story: string;
    /** Значения функции в узлах (целые). */
    profile: number[];
    beats: Beat[];
    /** Темп метронома, ударов в минуту. */
    bpm: number;
}

export interface Chart extends ChartSpec {
    segments: number;
    /** Верный ответ на каждый бит. */
    answers: Lane[];
}

/** Наклон отрезка между узлами i и i+1. */
export const segmentSlope = (profile: number[], i: number): number => {
    if (i < 0 || i + 1 >= profile.length) throw new RangeError('Отрезка с таким номером нет');
    return profile[i + 1] - profile[i];
};

/**
 * Наклон в точке бита. null означает, что касательной нет: в узле слева и
 * справа наклоны разные. На краях графика сосед только один, поэтому там
 * наклон определён.
 */
export const slopeAt = (profile: number[], beat: Beat): number | null => {
    if (beat.kind === 'segment') return segmentSlope(profile, beat.index);
    const i = beat.index;
    if (i < 0 || i >= profile.length) throw new RangeError('Узла с таким номером нет');
    if (i === 0) return segmentSlope(profile, 0);
    if (i === profile.length - 1) return segmentSlope(profile, i - 1);
    const left = segmentSlope(profile, i - 1);
    const right = segmentSlope(profile, i);
    return left === right ? left : null;
};

/** Куда попадает наклон. Пороги целые, потому что целые и сами наклоны. */
export const laneFor = (slope: number | null): Lane => {
    if (slope === null) return 'kink';
    if (slope >= 2) return 'steepUp';
    if (slope > 0) return 'up';
    if (slope === 0) return 'flat';
    return slope > -2 ? 'down' : 'steepDown';
};

export const answerFor = (profile: number[], beat: Beat): Lane => laneFor(slopeAt(profile, beat));

/** Координата бита по оси x — для отрисовки. */
export const beatX = (beat: Beat): number =>
    beat.kind === 'segment' ? beat.index + 0.5 : beat.index;

/** Узел, где наклон слева и справа совпал: выглядит как угол, но им не является. */
export const isSmoothNode = (profile: number[], index: number): boolean =>
    index > 0 && index < profile.length - 1
    && segmentSlope(profile, index - 1) === segmentSlope(profile, index);

/** Печать наклона: минус типографский, у положительных явный плюс, ноль без знака. */
export const formatSlope = (slope: number): string => {
    if (slope === 0) return '0';
    return slope < 0 ? `−${Math.abs(slope)}` : `+${slope}`;
};

/** Склонение «промах» по-русски: 1 промах, 2 промаха, 5 промахов. */
export const missesPhrase = (n: number): string => {
    const mod100 = Math.abs(n) % 100;
    const mod10 = mod100 % 10;
    const word = mod100 >= 11 && mod100 <= 14 ? 'промахов'
        : mod10 === 1 ? 'промах'
            : mod10 >= 2 && mod10 <= 4 ? 'промаха' : 'промахов';
    return `${n} ${word}`;
};

/** Звёзды: сколько битов угадано. */
export const starsForHits = (hits: number, total: number): 0 | 1 | 2 | 3 => {
    if (hits === total) return 3;
    if (hits === total - 1) return 2;
    return hits * 2 >= total ? 1 : 0;
};

/** Собирает уровень, громко падая на нечестном. */
export const buildChart = (spec: ChartSpec): Chart => {
    if (spec.profile.length < 4 || spec.profile.length > 15) {
        throw new Error(`Уровень ${spec.level_id}: график должен иметь от 4 до 15 узлов`);
    }
    if (spec.profile.some((v) => !Number.isInteger(v))) {
        throw new Error(`Уровень ${spec.level_id}: значения в узлах должны быть целыми`);
    }
    if (spec.beats.length < 4 || spec.beats.length > 10) {
        throw new Error(`Уровень ${spec.level_id}: битов должно быть от 4 до 10`);
    }
    if (spec.bpm < 30 || spec.bpm > 180) {
        throw new Error(`Уровень ${spec.level_id}: темп должен быть от 30 до 180 ударов в минуту`);
    }

    const segments = spec.profile.length - 1;
    for (const beat of spec.beats) {
        if (beat.kind === 'segment' && (beat.index < 0 || beat.index >= segments)) {
            throw new Error(`Уровень ${spec.level_id}: бит на несуществующем отрезке ${beat.index}`);
        }
        if (beat.kind === 'node' && (beat.index < 0 || beat.index >= spec.profile.length)) {
            throw new Error(`Уровень ${spec.level_id}: бит на несуществующем узле ${beat.index}`);
        }
    }

    // Биты идут слева направо: иначе метроном скачет по графику как попало.
    const xs = spec.beats.map(beatX);
    for (let i = 1; i < xs.length; i++) {
        if (xs[i] <= xs[i - 1]) {
            throw new Error(`Уровень ${spec.level_id}: биты должны идти слева направо и не повторяться`);
        }
    }

    const answers = spec.beats.map((b) => answerFor(spec.profile, b));

    if (new Set(answers).size < 2) {
        throw new Error(`Уровень ${spec.level_id}: все ответы одинаковы — размечать нечего`);
    }

    if (spec.tier >= 2 && new Set(answers).size < 3) {
        throw new Error(`Уровень ${spec.level_id}: со второго тира нужно хотя бы три разных ответа`);
    }

    if (spec.tier >= 3) {
        if (!answers.includes('kink')) {
            throw new Error(`Уровень ${spec.level_id}: на третьем тире нужен хотя бы один излом`);
        }
        // И хотя бы один узел БЕЗ излома: иначе «бит в узле = излом» становится
        // безошибочным правилом, и думать снова не надо.
        const smooth = spec.beats.some((b) => b.kind === 'node' && isSmoothNode(spec.profile, b.index));
        if (!smooth) {
            throw new Error(
                `Уровень ${spec.level_id}: нужен бит в узле без излома — иначе «узел значит излом» работает всегда`,
            );
        }
    }

    return { ...spec, segments, answers };
};
