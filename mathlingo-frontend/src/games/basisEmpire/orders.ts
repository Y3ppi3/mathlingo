// src/games/basisEmpire/orders.ts
//
// Заказ — активная часть игры: дан целевой вектор, дана полка цехов, собери
// цепочку, которая даёт ровно его.
//
// ГЕНЕРАЦИЯ ОТ ОТВЕТА, КАК В ОСТАЛЬНЫХ ИГРАХ, НО С ПОЛНЫМ ПЕРЕБОРОМ.
// Полка мала (до шести цехов, до четырёх мест), поэтому все расстановки —
// это сотни вариантов, а не миллионы: их можно просто перечислить целиком.
// Это лучше случайной выборки с проверками, потому что даёт точные ответы на
// вопросы, из-за которых уровень может оказаться нечестным:
//
//   • «Порядок вообще важен?» Если все цеха полки попарно коммутируют, любая
//     расстановка даёт один выход, и заказ учит ровно ничему. Отбраковка.
//   • «Решение единственно?» Цель выбирается только среди выходов, которые
//     даёт РОВНО ОДНА расстановка. Иначе игрок попадает в цель случайно и
//     уносит вывод «повезло», а не «порядок решает».
//   • «Честен ли par?» Проверяется, что никакая более КОРОТКАЯ цепочка в ту
//     же цель не попадает. Без этой проверки par брался бы из длины эталона,
//     а на деле уровень закрывался бы за меньшее число ходов — и три звезды
//     доставались бы тому, кто нашёл короткий путь, а не тому, кто понял
//     композицию. Ровно на этом уже спотыкался генератор «Взлома: Эшелон».
//
// Никаких импортов React/DOM.
import { frFormat, frToNumber, type Frac } from '../matrix/fraction';
import { vectorEquals } from '../matrix/forms';
import { chainOutput, vecFromNumbers } from '../matrix/multiply';
import { mulberry32, randInt } from '../rng';
import { BASE_INPUT, workshopById } from './workshops';

/** Описание заказа в конфиге уровня — то, что пишет человек. */
export interface OrderSpec {
    id: string;
    title: string;
    /** Реплика заказчика — подача, на правила не влияет. */
    brief: string;
    /** Сколько цехов в эталонной цепочке. Он же par по ходам. */
    slots: number;
    /** Полка доступных цехов. */
    workshopIds: readonly string[];
    /** Награда монетами за сдачу. */
    reward: number;
    seed: number;
}

/** Готовый заказ — то, что видит движок. */
export interface Order {
    spec: OrderSpec;
    /** Цель в точных дробях — по ней идёт проверка попадания. */
    target: Frac[];
    /** Она же в числах — для показа. */
    targetNumbers: number[];
    /** Эталонная расстановка. Показывается только в разборе после сдачи. */
    solution: string[];
    /** Минимальное число ходов = длина эталона (доказано перебором). */
    par: number;
}

const outputOf = (chainIds: readonly string[]): Frac[] =>
    chainOutput(chainIds.map((id) => workshopById(id).matrix), vecFromNumbers([...BASE_INPUT]));

const outputKey = (output: readonly Frac[]): string => output.map(frFormat).join('|');

/**
 * Все упорядоченные расстановки ровно указанной длины (размещения без
 * повторений): один цех нельзя поставить в цепочку дважды.
 */
export const arrangements = (ids: readonly string[], size: number): string[][] => {
    if (size === 0) return [[]];
    if (size > ids.length) return [];
    const result: string[][] = [];
    const walk = (prefix: string[], remaining: readonly string[]): void => {
        if (prefix.length === size) {
            result.push([...prefix]);
            return;
        }
        for (let i = 0; i < remaining.length; i++) {
            prefix.push(remaining[i]);
            walk(prefix, [...remaining.slice(0, i), ...remaining.slice(i + 1)]);
            prefix.pop();
        }
    };
    walk([], ids);
    return result;
};

/** Сколько различных выходов даёт полка на цепочках указанной длины. */
export const distinctOutputCount = (ids: readonly string[], size: number): number =>
    new Set(arrangements(ids, size).map((chain) => outputKey(outputOf(chain)))).size;

/**
 * Строит заказ по спецификации. Бросает, если спецификация не даёт честного
 * уровня, — это ошибка конфига, и обнаружить её должен тест, а не игрок.
 */
export const buildOrder = (spec: OrderSpec): Order => {
    const shelf = spec.workshopIds;
    if (spec.slots < 1 || spec.slots > shelf.length) {
        throw new Error(`${spec.id}: мест ${spec.slots} при полке из ${shelf.length} цехов`);
    }

    const full = arrangements(shelf, spec.slots);
    const byOutput = new Map<string, string[][]>();
    for (const chain of full) {
        const key = outputKey(outputOf(chain));
        const bucket = byOutput.get(key);
        if (bucket === undefined) byOutput.set(key, [chain]);
        else bucket.push(chain);
    }

    if (byOutput.size < 2) {
        throw new Error(`${spec.id}: все расстановки дают один выход — порядок цехов ни на что не влияет`);
    }

    // Короткие цепочки: их выходы — «запрещённые» цели, иначе par окажется враньём.
    const shorterKeys = new Set<string>();
    for (let size = 0; size < spec.slots; size++) {
        for (const chain of arrangements(shelf, size)) {
            shorterKeys.add(outputKey(outputOf(chain)));
        }
    }

    const candidates = [...byOutput.entries()]
        .filter(([key, chains]) => chains.length === 1 && !shorterKeys.has(key))
        .map(([, chains]) => chains[0])
        // Порядок Map зависит от порядка перебора — сортируем, чтобы seed
        // означал одно и то же независимо от него.
        .sort((a, b) => a.join('>').localeCompare(b.join('>')));

    if (candidates.length === 0) {
        throw new Error(`${spec.id}: нет цели с единственным решением длины ${spec.slots}`);
    }

    const rng = mulberry32(spec.seed);
    const solution = candidates[randInt(rng, 0, candidates.length - 1)];
    const target = outputOf(solution);

    return {
        spec,
        target,
        targetNumbers: target.map(frToNumber),
        solution,
        par: solution.length,
    };
};

/** Попадает ли цепочка ровно в цель заказа. */
export const hitsTarget = (order: Order, chainIds: readonly string[]): boolean =>
    chainIds.length > 0 && vectorEquals(outputOf(chainIds), order.target);

/** Выход цепочки — для live-превью позиций вставки. */
export const previewOutput = (chainIds: readonly string[]): Frac[] => outputOf(chainIds);
