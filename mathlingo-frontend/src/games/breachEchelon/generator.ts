// src/games/breachEchelon/generator.ts
//
// Генерация уровней «Взлома: Эшелон» ОТ ЦЕЛИ НАЗАД — ответ на открытый
// вопрос №1 роадмапа.
//
// Идея. Вместо того чтобы брать случайную матрицу и надеяться, что она
// решаема за отведённый буфер, мы начинаем с УЖЕ РЕШЁННОГО состояния и
// откатываем по нему случайные элементарные операции. Так разрешимость
// уровня гарантирована ПОСТРОЕНИЕМ, а эталонный путь известен бесплатно —
// это в точности обратные операции в обратном порядке.
//
// Откат идёт двумя стадиями, и это же даёт вложенность целей («короткая цель
// — префикс длинной»), которой требует раздел 1 роадмапа:
//
//   I  --clean-->  R (ступенчатая)  --break-->  S (стартовая матрица игрока)
//
//   clean — операции, СОХРАНЯЮЩИЕ ступенчатость (Ri += k·Rj при i<j и
//           масштабирование): они портят «чистоту» RREF, но не саму ступень;
//   break — операции, ЛОМАЮЩИЕ ступенчатость (Ri += k·Rj при i>j и
//           перестановки): именно они создают ненули под ведущими.
//
// Игрок идёт обратно: сначала отменяет break — и ровно в этот момент матрица
// становится ступенчатой (закрывается цель 'ref'); затем отменяет clean — и
// приходит к I (закрываются 'rref' / 'inverse' / 'solve'). Никакого перебора
// и никакой проверки решаемости постфактум: вложенность целей — инвариант
// построения. Качество (величина дробей, «старт не должен быть уже решён»)
// всё же проверяется, и при неудаче генератор берёт следующий seed.
//
// Никаких импортов React/DOM.
import { mulberry32, pick, randInt, shuffle } from '../rng';
import { fr, frMagnitude } from '../matrix/fraction';
import {
    Cells, RowOp, applyRowOp, cloneCells, invertRowOp, rowOpKey,
} from '../matrix/rowOps';
import { identityCells } from '../matrix/forms';
import { BreachLayout, Daemon, DaemonType, checkDaemon, makeDaemon } from './daemons';

export interface BreachToken {
    id: string;
    op: RowOp;
    /** Параметр скрыт до скана: игрок видит тип операции, но не k / индексы. */
    hidden: boolean;
}

export interface BreachLevel {
    level_id: string;
    title: string;
    tier: number;
    layout: BreachLayout;
    initial: Cells;
    tokens: BreachToken[];
    daemons: Daemon[];
    /** Сколько всего операций можно применить за заход. */
    bufferLimit: number;
    /** Сколько раз можно вскрыть скрытый токен. Скан НЕ тратит ход (см. ниже). */
    scanLimit: number;
    /** Длина эталонного пути — от него считается bufferLimit. */
    par: number;
    /** Эталонная последовательность. Игроку не показывается; нужна тестам и подсказкам. */
    solution: RowOp[];
}

export interface LevelSpec {
    level_id: string;
    title: string;
    tier: number;
    size: number;
    augment: BreachLayout['augment'];
    daemons: DaemonType[];
    /** Сколько операций ломают ступенчатость (= длина пути до цели 'ref'). */
    breakSteps: number;
    /** Сколько операций портят «чистоту» RREF. У тира 1 в токены не попадают. */
    cleanSteps: number;
    /** Доля скрытых токенов, 0..1. */
    hiddenRatio: number;
    scanLimit: number;
    /** Запас ходов сверх пара. Чем выше тир, тем меньше права на ошибку. */
    slack: number;
    /** Токены-пустышки, которых нет в эталонном пути. */
    distractors: number;
    /** Порог «страшности» дробей в стартовой матрице (max(|числитель|, знаменатель)). */
    maxMagnitude: number;
}

// Множители подобраны так, чтобы и прямая, и обратная операция оставались
// счётными в уме: обратная к «×3» — это «×1/3», и она должна выглядеть как
// нормальный шаг нормировки, а не как наказание.
const COMBINE_FACTORS = [1, 2, 3, -1, -2, -3];
const SCALE_FACTORS = [2, 3, -1, -2];

/** Операции, сохраняющие ступенчатость: Ri += k·Rj при i<j, и масштабирование. */
const randomCleanOp = (rng: () => number, size: number): RowOp => {
    // При size = 2 пара i<j единственна, поэтому доля масштабирований выше —
    // иначе уровень выродится в повтор одного и того же сложения.
    if (rng() < (size === 2 ? 0.5 : 0.35)) {
        return { kind: 'scale', row: randInt(rng, 0, size - 1), factor: fr(pick(rng, SCALE_FACTORS)) };
    }
    const i = randInt(rng, 0, size - 2);
    const j = randInt(rng, i + 1, size - 1);
    return { kind: 'combine', target: i, source: j, factor: fr(pick(rng, COMBINE_FACTORS)) };
};

/** Операции, ломающие ступенчатость: Ri += k·Rj при i>j, и перестановки. */
const randomBreakOp = (rng: () => number, size: number): RowOp => {
    if (size >= 2 && rng() < 0.25) {
        const i = randInt(rng, 0, size - 2);
        const j = randInt(rng, i + 1, size - 1);
        return { kind: 'swap', i, j };
    }
    const j = randInt(rng, 0, size - 2);
    const i = randInt(rng, j + 1, size - 1);
    return { kind: 'combine', target: i, source: j, factor: fr(pick(rng, COMBINE_FACTORS)) };
};

/**
 * Внутри одной стадии нельзя дважды трогать одну и ту же пару строк: два
 * сложения с одинаковыми (target, source) частично гасят друг друга, и путь
 * вырождается в «R2 −= R1, потом R2 += 3·R1» вместо честного «R2 += 2·R1».
 * Человек такой путь не придумает, а объяснить его нечем.
 */
const stageIsClean = (ops: RowOp[]): boolean => {
    const touched = new Set<string>();
    for (const op of ops) {
        const pair =
            op.kind === 'swap' ? `swap:${Math.min(op.i, op.j)}:${Math.max(op.i, op.j)}`
                : op.kind === 'scale' ? `scale:${op.row}`
                    : `pair:${op.target}:${op.source}`;
        if (touched.has(pair)) return false;
        touched.add(pair);
    }
    return true;
};

/**
 * Есть ли путь короче maxDepth ходов, закрывающий цель, — перебором по всему
 * пулу токенов (включая пустышки), с досрочным выходом.
 *
 * Зачем: проверять только эталонный путь недостаточно. Реальный пример из
 * отладки — уровень с паром 3, где одна перестановка из пула закрывала цель
 * за ОДИН ход. Буфер считается от пара, поэтому такой уровень выдаётся как
 * «на 5 ходов», а проходится мгновенно: и сложность, и звёзды становятся
 * фикцией. Глубина ограничена — нас интересует только «короче, чем пар».
 */
const reachableWithin = (
    initial: Cells, tokens: RowOp[], daemon: Daemon, layout: BreachLayout, maxDepth: number,
): boolean => {
    if (maxDepth <= 0) return false;
    const used = new Array<boolean>(tokens.length).fill(false);

    const dfs = (cells: Cells, depth: number): boolean => {
        if (depth === 0) return false;
        for (let i = 0; i < tokens.length; i++) {
            if (used[i]) continue;
            used[i] = true;
            const next = applyRowOp(cells, tokens[i]);
            const hit = checkDaemon(next, daemon, layout) || dfs(next, depth - 1);
            used[i] = false;
            if (hit) return true;
        }
        return false;
    };

    return dfs(initial, maxDepth);
};

/** Стартовое (решённое) состояние: I, [I|I] или [I|x]. */
const buildTarget = (rng: () => number, spec: LevelSpec): Cells => {
    const base = identityCells(spec.size);
    if (spec.augment !== 'vector') return base;
    // Ответ x подбираем маленьким и целым: игрок должен прочитать его в
    // последнем столбце и сразу узнать «нормальный» ответ.
    return base.map((row) => [...row, fr(randInt(rng, -4, 4))]);
};

const worstMagnitude = (cells: Cells): number =>
    cells.reduce((worst, row) => row.reduce((w, cell) => Math.max(w, frMagnitude(cell)), worst), 0);

/**
 * Одна попытка сборки уровня по seed. Возвращает null, если получившийся
 * уровень не проходит контроль качества — вызывающий берёт следующий seed.
 */
const attempt = (spec: LevelSpec, seed: number): BreachLevel | null => {
    const rng = mulberry32(seed);
    const daemons = spec.daemons.map(makeDaemon);
    const layout: BreachLayout = { size: spec.size, augment: spec.augment };

    const target = buildTarget(rng, spec);

    // Стадия clean: I -> R (ступенчатая, но «грязная»).
    const cleanOps: RowOp[] = [];
    let cells = target;
    for (let k = 0; k < spec.cleanSteps; k++) {
        const op = randomCleanOp(rng, spec.size);
        cleanOps.push(op);
        cells = applyRowOp(cells, op);
    }
    // Стадия break: R -> S (стартовая матрица игрока).
    const breakOps: RowOp[] = [];
    for (let k = 0; k < spec.breakSteps; k++) {
        const op = randomBreakOp(rng, spec.size);
        breakOps.push(op);
        cells = applyRowOp(cells, op);
    }

    // Для [A|I] правый блок НЕ участвовал в перемешивании: игрок должен
    // получить честную расширенную матрицу, где справа стоит ровно единичная.
    // Ходы всё равно применяются к полной строке, поэтому эталонный путь
    // остаётся верным — он определяется только левым блоком.
    let initial = cells;
    if (spec.augment === 'identity') {
        const right = identityCells(spec.size);
        initial = cells.map((row, i) => [...row, ...right[i]]);
    }

    // Эталонный путь = обратные операции в обратном порядке. Тир 1 требует
    // только ступенчатости, поэтому clean-часть в путь (и в токены) не идёт.
    const includeClean = spec.daemons.some((d) => d !== 'ref');
    const solution: RowOp[] = [
        ...[...breakOps].reverse().map(invertRowOp),
        ...(includeClean ? [...cleanOps].reverse().map(invertRowOp) : []),
    ];

    // — Контроль качества —

    if (worstMagnitude(initial) > spec.maxMagnitude) return null;
    // Старт не должен уже удовлетворять ни одной цели: иначе уровень
    // засчитывается до первого хода.
    if (daemons.some((d) => checkDaemon(initial, d, layout))) return null;
    // Внутри стадии одна пара строк трогается один раз — см. stageIsClean.
    if (!stageIsClean(breakOps)) return null;
    if (includeClean && !stageIsClean(cleanOps)) return null;
    // Вырожденные откаты (операция и её обратная подряд) съедают ход впустую.
    const solutionKeys = solution.map(rowOpKey);
    if (new Set(solutionKeys).size !== solutionKeys.length) return null;

    // — Проверка симуляцией: инвариант вложенности целей должен выполняться
    //   на самом деле, а не только «по замыслу». Дешевле, чем ловить это в UI.
    const firstHit = new Map<string, number>();
    let sim = cloneCells(initial);
    for (let step = 0; step < solution.length; step++) {
        sim = applyRowOp(sim, solution[step]);
        for (const d of daemons) {
            if (!firstHit.has(d.id) && checkDaemon(sim, d, layout)) firstHit.set(d.id, step + 1);
        }
    }
    if (firstHit.size !== daemons.length) return null; // какая-то цель недостижима
    if (daemons.length > 1) {
        const refStep = firstHit.get('ref');
        const others = daemons.filter((d) => d.id !== 'ref').map((d) => firstHit.get(d.id)!);
        // 'ref' обязана закрываться строго раньше финальной цели, иначе
        // «выбрать порядок» перестаёт быть решением и остаётся один путь.
        if (refStep === undefined || others.some((s) => s <= refStep)) return null;
    }
    if (!daemons.some((d) => firstHit.get(d.id) === solution.length)) return null;

    // — Токены: эталонный путь + пустышки, вперемешку —

    const usedKeys = new Set(solutionKeys);
    const distractors: RowOp[] = [];
    let guard = 0;
    while (distractors.length < spec.distractors && guard++ < 200) {
        const op = rng() < 0.5 ? randomCleanOp(rng, spec.size) : randomBreakOp(rng, spec.size);
        const key = rowOpKey(op);
        if (usedKeys.has(key)) continue;
        usedKeys.add(key);
        distractors.push(op);
    }
    if (distractors.length < spec.distractors) return null;

    // — Пар должен быть настоящим: никакая комбинация токенов из пула не
    //   обязана закрывать финальную цель быстрее эталонного пути. Проверяем
    //   только глубину «короче пара» и не глубже 4 ходов — дальше перебор
    //   растёт факториально, а выигрыш в один ход на длинном уровне терпим.
    const pool = [...solution, ...distractors];
    const finalDaemon = daemons[daemons.length - 1];
    const searchDepth = Math.min(solution.length - 1, 4);
    if (reachableWithin(initial, pool, finalDaemon, layout, searchDepth)) return null;
    // «Ступень» на многоцелевых уровнях тоже не должна доставаться в один ход:
    // иначе половина награды выдаётся до того, как игрок что-то понял.
    if (daemons.length > 1 && reachableWithin(initial, pool, daemons[0], layout, 1)) return null;

    const ops = shuffle(rng, [...solution, ...distractors]);
    const hiddenCount = Math.floor(ops.length * spec.hiddenRatio);
    const hiddenIdx = new Set(shuffle(rng, ops.map((_, i) => i)).slice(0, hiddenCount));
    const tokens: BreachToken[] = ops.map((op, i) => ({
        id: `${spec.level_id}-t${i}`,
        op,
        hidden: hiddenIdx.has(i),
    }));

    return {
        level_id: spec.level_id,
        title: spec.title,
        tier: spec.tier,
        layout,
        initial,
        tokens,
        daemons,
        // Ответ на открытый вопрос №4 роадмапа: буфер считается от РЕАЛЬНОГО
        // пара, а не от размера матрицы. Формула «от matrix_size и tier» не
        // знает, сколько шагов на самом деле нужно этой конкретной матрице, и
        // либо душит уровень, либо оставляет лишние ходы — а лишний ход
        // снимает всё напряжение выбора «добивать или закрыть короткую цель».
        bufferLimit: solution.length + spec.slack,
        scanLimit: spec.scanLimit,
        par: solution.length,
        solution,
    };
};

/**
 * Собирает уровень по спецификации, перебирая seed'ы до первого, прошедшего
 * контроль качества. Детерминирован: один и тот же spec+seed всегда даёт
 * один и тот же уровень (иначе рекорды между заходами несравнимы).
 */
export const generateLevel = (spec: LevelSpec, seed: number): BreachLevel => {
    for (let offset = 0; offset < 400; offset++) {
        const level = attempt(spec, seed + offset * 7919);
        if (level) return level;
    }
    throw new Error(`Не удалось собрать уровень ${spec.level_id} — ослабьте ограничения спецификации`);
};
