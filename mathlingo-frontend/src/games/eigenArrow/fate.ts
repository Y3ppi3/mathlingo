// src/games/eigenArrow/fate.ts
//
// Режим «Приговор» для «Стрелки Судьбы» — тиры 3–4 из роадмапа
// «Собственные частоты»: матрицы, у которых судьбы в прежнем смысле НЕТ.
// Базовый режим игры («Прицел судьбы») умеет только один случай — когда
// степенная итерация сходится к одной линии, и solver.analyzeMatrix честно
// отбраковывает все остальные. Здесь эти остальные и живут.
//
// Три судьбы, и это исчерпывающий список для вещественной 2×2:
//   settles    — орбита сходится к ОДНОЙ линии (|λ₁| > |λ₂|, кратный корень,
//                а также A = λ·I, где неподвижна вообще любая линия);
//   alternates — орбита в точности периода 2 (λ и −λ: тогда A² = λ²·I, значит
//                после двух тиков направление возвращается на место);
//   spins      — комплексные λ: вещественных неподвижных линий нет совсем.
//
// ВАЖНО, почему классификации по одним собственным значениям мало: поворот
// ровно на 90° имеет комплексные λ, но по ЛИНИЯМ (а стрелка — линия, см.
// vector.ts) даёт период 2, то есть выглядит как «две по очереди». Поэтому
// уровни дополнительно проверяются симуляцией — см. validateFateLevel.
//
// Никаких импортов React/DOM: всё чисто и тестируется отдельно от UI.
import { type Mat2, type Vec2, lineAngleDeg, lineDiffDeg, vecFromAngle } from './vector';
import { powerStep } from './engine';
import { eigenvectorFor } from './solver';

// Линейные углы — примитив уровня vector.ts; здесь только пробрасываем, чтобы
// режим «Приговор» читался одним импортом.
export { lineAngleDeg, lineDiffDeg };

export type FateKind = 'settles' | 'alternates' | 'spins';

const EPS = 1e-9;

/** Число для разбора: 2 знака, типографский минус, без «-0». */
const fmt = (x: number): string => {
    const r = Math.round(x * 100) / 100;
    if (Object.is(r, -0) || r === 0) return '0';
    return r < 0 ? `−${Math.abs(r)}` : String(r);
};

/** Формулировки приговоров — ровно то, между чем выбирает игрок. */
export const KIND_TITLE: Record<FateKind, string> = {
    settles: 'Придёт к одной линии',
    alternates: 'Будет прыгать между двумя',
    spins: 'Будет крутиться без конца',
};

/**
 * Что уточняет игрок при каждом приговоре. Подписи привязаны к ВЫБОРУ игрока,
 * а не к истине: иначе экран сам сообщал бы, какая судьба правильная.
 */
export const REFINE_LABEL: Record<FateKind, string> = {
    settles: 'Угол линии, к которой придёт стрелка',
    alternates: 'Угол второй линии — где стрелка после одного тика',
    spins: 'Поворот за тик, против часовой',
};

export interface Fate {
    kind: FateKind;
    /** Что игрок уточняет после приговора, в градусах [0, 180). */
    refineDeg: number;
    /** Одна фраза «почему» для разбора после тиков. */
    why: string;
    /** Собственные значения словами. */
    lambda: string;
}

/**
 * Поворот линии за один тик, в градусах [0, 180), отсчёт против часовой.
 * Определён только для матриц подобия ([[a,−b],[b,a]] с точностью до
 * масштаба): у них угол поворота одинаков для любого направления. Для прочих
 * комплексных матриц поворот за тик разный на разных направлениях — тогда
 * бросаем, и такой уровень просто не соберётся.
 */
export const lineTurnPerTick = (A: Mat2): number => {
    const probes = [0, 17, 41, 73, 119, 155].map(vecFromAngle);
    const turns = probes.map((v) => {
        const before = lineAngleDeg(v);
        const after = lineAngleDeg(powerStep(A, v));
        return ((after - before) % 180 + 180) % 180;
    });
    for (const t of turns) {
        if (lineDiffDeg(t, turns[0]) > 1e-6) {
            throw new Error('Поворот за тик не постоянен: матрица не является подобием');
        }
    }
    return turns[0];
};

/**
 * Приговор матрице: что будет со стрелкой, если тикать вечно.
 * Зависит и от матрицы, и от старта: у «двух по очереди» вторая линия — это
 * A·старт, а у A = λ·I судьба вообще там, где игрок стоит.
 */
export const classifyFate = (A: Mat2, start: Vec2): Fate => {
    const [[a, b], [c, d]] = A;
    const tr = a + d;
    const det = a * d - b * c;
    const disc = tr * tr - 4 * det;

    // Комплексные корни: ни одной вещественной неподвижной линии.
    if (disc < -EPS) {
        const im = Math.sqrt(-disc) / 2;
        return {
            kind: 'spins',
            refineDeg: lineTurnPerTick(A),
            why: 'Собственные значения комплексные — вещественных неподвижных направлений нет вообще, стрелка обходит круг снова и снова.',
            lambda: `λ = ${fmt(tr / 2)} ± ${fmt(im)}·i`,
        };
    }

    // Кратный корень.
    if (Math.abs(disc) <= EPS) {
        const lam = tr / 2;
        const scalar = Math.abs(b) <= EPS && Math.abs(c) <= EPS;
        if (scalar) {
            return {
                kind: 'settles',
                refineDeg: lineAngleDeg(start),
                why: `A = ${fmt(lam)}·I растягивает всё одинаково и никуда не поворачивает: неподвижна любая линия, поэтому стрелка остаётся ровно там, откуда стартовала.`,
                lambda: `λ₁ = λ₂ = ${fmt(lam)}, и A = λ·I`,
            };
        }
        return {
            kind: 'settles',
            refineDeg: lineAngleDeg(eigenvectorFor(A, lam)),
            why: `Корень кратный (λ₁ = λ₂ = ${fmt(lam)}), собственное направление всего одно. Стрелка к нему приходит — но ползёт, а не защёлкивается: сходимость здесь как 1/n, а не в разы за тик.`,
            lambda: `λ₁ = λ₂ = ${fmt(lam)}, собственный вектор один`,
        };
    }

    // Вещественные различные.
    const s = Math.sqrt(disc);
    const l1 = (tr + s) / 2;
    const l2 = (tr - s) / 2;

    // Равные модули при различных λ бывают ровно когда λ₂ = −λ₁.
    if (Math.abs(Math.abs(l1) - Math.abs(l2)) <= EPS * Math.max(1, Math.abs(l1))) {
        return {
            kind: 'alternates',
            refineDeg: lineAngleDeg(powerStep(A, start)),
            why: `λ и −λ равны по модулю, поэтому ни одно направление не пересиливает. Зато A² = λ²·I, и через два тика стрелка возвращается точно на место: она вечно ходит между двумя линиями.`,
            lambda: `λ₁ = ${fmt(l1)}, λ₂ = ${fmt(l2)} — равны по модулю`,
        };
    }

    const dom = Math.abs(l1) > Math.abs(l2) ? l1 : l2;
    const sec = Math.abs(l1) > Math.abs(l2) ? l2 : l1;
    return {
        kind: 'settles',
        refineDeg: lineAngleDeg(eigenvectorFor(A, dom)),
        why: `|λ₁| > |λ₂|: главное направление растягивается сильнее остальных и со временем перевешивает — обычный случай, как в основном режиме игры.`,
        lambda: `λ₁ = ${fmt(dom)}, λ₂ = ${fmt(sec)}`,
    };
};

// --- Приговор игрока ---

export const ACCURATE_DEG = 5;
export const CLOSE_DEG = 15;

export interface FateGuess {
    kind: FateKind;
    refineDeg: number;
}

export interface Judgement {
    verdictCorrect: boolean;
    /** Промах уточнения. Если приговор неверен — 90 (уточнять было нечего). */
    refineErrorDeg: number;
    /** Только для вращения: величина угадана, а сторона — нет. */
    mirrored: boolean;
    stars: 0 | 1 | 2 | 3;
}

/**
 * Судим заход. Приговор — главное: ошибся в типе судьбы, и уточнение теряет
 * смысл (число значит уже не то), поэтому 0★ и разбор вместо очков.
 */
export const judge = (fate: Fate, guess: FateGuess): Judgement => {
    if (guess.kind !== fate.kind) {
        return { verdictCorrect: false, refineErrorDeg: 90, mirrored: false, stars: 0 };
    }
    const refineErrorDeg = lineDiffDeg(guess.refineDeg, fate.refineDeg);
    const mirrored = fate.kind === 'spins'
        && refineErrorDeg > ACCURATE_DEG
        && lineDiffDeg(guess.refineDeg, 180 - fate.refineDeg) <= ACCURATE_DEG;
    const stars: 0 | 1 | 2 | 3 = refineErrorDeg <= ACCURATE_DEG ? 3
        : refineErrorDeg <= CLOSE_DEG ? 2 : 1;
    return { verdictCorrect: true, refineErrorDeg, mirrored, stars };
};

// --- Уровни ---

export interface FateLevelSpec {
    level_id: string;
    title: string;
    tier: 3 | 4;
    story: string;
    matrix: number[][]; // 2×2
    start: number[];    // стартовая стрелка
}

export interface FateLevel extends FateLevelSpec {
    fate: Fate;
}

/** Сколько тиков показываем игроку в разборе. */
export const SHOWN_TICKS = 12;

/** Линейные углы орбиты: [старт, после 1 тика, …]. */
export const lineOrbit = (A: Mat2, start: Vec2, ticks: number): number[] => {
    const out: number[] = [];
    let v: Vec2 = start;
    out.push(lineAngleDeg(v));
    for (let i = 0; i < ticks; i++) {
        v = powerStep(A, v);
        out.push(lineAngleDeg(v));
    }
    return out;
};

/**
 * Проверка уровня симуляцией — не доверяем одной формуле.
 * Ловит в том числе поворот ровно на 90°: у него комплексные λ, но по линиям
 * период 2, и приговор «крутится без конца» игроку доказать было бы нечем.
 */
export const validateFateLevel = (spec: FateLevelSpec): { valid: boolean; reason?: string } => {
    const m = spec.matrix;
    if (!Array.isArray(m) || m.length !== 2 || m.some((r) => !Array.isArray(r) || r.length !== 2)) {
        return { valid: false, reason: 'Матрица должна быть 2×2' };
    }
    if (!Array.isArray(spec.start) || spec.start.length !== 2) {
        return { valid: false, reason: 'Стартовая стрелка должна иметь 2 компоненты' };
    }
    if (spec.start[0] === 0 && spec.start[1] === 0) {
        return { valid: false, reason: 'Стартовая стрелка не может быть нулевой' };
    }

    const A = m as unknown as Mat2;
    const start = spec.start as unknown as Vec2;
    let fate: Fate;
    try {
        fate = classifyFate(A, start);
    } catch (e) {
        return { valid: false, reason: (e as Error).message };
    }

    // Сходимость кратного корня алгебраическая (~1/n), поэтому «пришла ли» —
    // смотрим далеко, а не на тех 12 тиках, что видит игрок.
    const long = lineOrbit(A, start, 400);
    const shown = long.slice(0, SHOWN_TICKS + 1);

    if (fate.kind === 'settles') {
        const end = long[long.length - 1];
        if (lineDiffDeg(end, fate.refineDeg) > 1) {
            return { valid: false, reason: 'Орбита не приходит к заявленной линии' };
        }
    }

    if (fate.kind === 'alternates') {
        for (let i = 0; i + 2 < shown.length; i++) {
            if (lineDiffDeg(shown[i], shown[i + 2]) > 1e-6) {
                return { valid: false, reason: 'Орбита не имеет период 2' };
            }
        }
        if (lineDiffDeg(shown[0], shown[1]) < 5) {
            return { valid: false, reason: 'Обе линии почти совпали: старт слишком близок к собственному вектору' };
        }
    }

    if (fate.kind === 'spins') {
        // Достаточно много различимых линий — иначе «вращение» неотличимо от
        // хождения по паре-тройке линий (поворот на 90°, 60°, 45°…).
        const distinct: number[] = [];
        for (const angle of shown) {
            if (!distinct.some((x) => lineDiffDeg(x, angle) < 2)) distinct.push(angle);
        }
        if (distinct.length < 5) {
            return { valid: false, reason: `Вращение выглядит как ${distinct.length} фиксированных линий` };
        }
        if (lineDiffDeg(shown[shown.length - 1], shown[shown.length - 2]) < 5) {
            return { valid: false, reason: 'Вращение затухает — стрелка почти остановилась' };
        }
    }

    return { valid: true };
};

/** Собирает уровень, громко падая на нечестном. */
export const buildFateLevel = (spec: FateLevelSpec): FateLevel => {
    const validation = validateFateLevel(spec);
    if (!validation.valid) {
        throw new Error(`Некорректный уровень ${spec.level_id}: ${validation.reason}`);
    }
    return {
        ...spec,
        fate: classifyFate(spec.matrix as unknown as Mat2, spec.start as unknown as Vec2),
    };
};
