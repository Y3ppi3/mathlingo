// src/games/breachEchelon/levels.ts
//
// Пять уровней «Взлома: Эшелон». Прогрессия — по ТИПУ целевого условия, а не
// по размеру сетки (раздел 3 роадмапа): ступень -> чистая ступень -> обратная
// матрица -> система Ax = b. Размер матрицы почти не растёт; растёт то, что
// от игрока требуется получить.
//
// Уровни собираются генератором детерминированно по seed — как и в остальных
// матричных играх, это локальный источник, а не таблица в БД: буфер и пар
// вычисляются из реального эталонного пути, поэтому «отредактировать уровень
// руками» нельзя так, чтобы он остался согласованным.
import { BreachLevel, LevelSpec, generateLevel } from './generator';

interface SpecWithSeed extends LevelSpec {
    seed: number;
}

const SPECS: SpecWithSeed[] = [
    {
        level_id: 'be-1',
        title: 'Первая ступень',
        tier: 1,
        size: 2,
        augment: 'none',
        daemons: ['ref'],
        breakSteps: 2,
        cleanSteps: 2,
        hiddenRatio: 0,
        scanLimit: 0,
        slack: 2,
        distractors: 2,
        maxMagnitude: 12,
        seed: 1041,
    },
    {
        level_id: 'be-2',
        title: 'Три строки',
        tier: 1,
        size: 3,
        augment: 'none',
        daemons: ['ref'],
        breakSteps: 3,
        cleanSteps: 2,
        hiddenRatio: 0,
        scanLimit: 0,
        slack: 2,
        distractors: 3,
        maxMagnitude: 12,
        seed: 2087,
    },
    {
        level_id: 'be-3',
        title: 'Чистая ступень',
        tier: 2,
        size: 3,
        augment: 'none',
        daemons: ['ref', 'rref'],
        breakSteps: 2,
        cleanSteps: 3,
        hiddenRatio: 0.2,
        scanLimit: 2,
        slack: 1,
        distractors: 3,
        maxMagnitude: 14,
        seed: 3313,
    },
    {
        level_id: 'be-4',
        title: 'Обратная матрица',
        tier: 3,
        size: 3,
        augment: 'identity',
        daemons: ['ref', 'inverse'],
        breakSteps: 2,
        cleanSteps: 3,
        hiddenRatio: 1 / 3,
        scanLimit: 2,
        slack: 1,
        distractors: 3,
        maxMagnitude: 16,
        seed: 4457,
    },
    {
        level_id: 'be-5',
        title: 'Система Ax = b',
        tier: 4,
        size: 3,
        augment: 'vector',
        daemons: ['ref', 'solve'],
        breakSteps: 3,
        cleanSteps: 3,
        hiddenRatio: 1 / 3,
        scanLimit: 2,
        slack: 1,
        distractors: 4,
        maxMagnitude: 18,
        seed: 5591,
    },
];

/**
 * Готовые уровни. Собираются один раз при импорте: если спецификация окажется
 * несобираемой, падаем громко на старте, а не даём игроку упереться в
 * неразрешимый уровень (тот же приём, что в «Побеге Гаусса-Жордана»).
 */
export const BREACH_LEVELS: BreachLevel[] = SPECS.map(({ seed, ...spec }) => generateLevel(spec, seed));

export const getLevelById = (levelId: string): BreachLevel | undefined =>
    BREACH_LEVELS.find((l) => l.level_id === levelId);

export const getNextLevelId = (levelId: string): string | undefined => {
    const index = BREACH_LEVELS.findIndex((l) => l.level_id === levelId);
    return index >= 0 ? BREACH_LEVELS[index + 1]?.level_id : undefined;
};

export { SPECS as BREACH_LEVEL_SPECS };
