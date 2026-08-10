// src/games/breachEchelon/daemons.ts
//
// Цели уровня («демоны», по аналогии с Breach Protocol). Ключевое отличие от
// оригинала: здесь цель — не совпадение строки хексов, а РЕАЛЬНОЕ состояние
// матрицы. После каждого хода движок прогоняет текущую матрицу через все
// незакрытые цели, поэтому «закрыть цель» нельзя иначе, чем действительно
// приведя матрицу к нужной форме.
//
// Цели спроектированы как ПРЕФИКСЫ друг друга: 'ref' закрывается по пути к
// 'rref'/'inverse'/'solve'. Генератор гарантирует эту вложенность построением
// (см. generator.ts), а не подбором.
//
// Никаких импортов React/DOM.
import { Cells } from '../matrix/rowOps';
import { extractSolution, isIdentityBlock, isREF, isRREF } from '../matrix/forms';

export type DaemonType = 'ref' | 'rref' | 'inverse' | 'solve';

/**
 * Форма рабочей матрицы уровня.
 * size    — порядок коэффициентного блока A (он же число строк);
 * augment — что приписано справа: ничего, единичная матрица (для поиска A⁻¹)
 *           или столбец свободных членов (для Ax = b).
 */
export interface BreachLayout {
    size: number;
    augment: 'none' | 'identity' | 'vector';
}

export interface Daemon {
    id: string;
    type: DaemonType;
    title: string;
    hint: string;    // что именно требуется — показываем в панели целей
    reward: number;  // очки; звёзды считаются отдельно, от доли закрытых целей
}

export const DAEMON_META: Record<DaemonType, { title: string; hint: string; reward: number }> = {
    ref: {
        title: 'Ступень',
        hint: 'Ниже каждого ведущего элемента — только нули.',
        reward: 50,
    },
    rref: {
        title: 'Чистая ступень',
        hint: 'Ведущие элементы равны 1, а в их столбцах больше ничего нет.',
        reward: 120,
    },
    inverse: {
        title: 'Обратная',
        hint: 'Слева должна остаться единичная матрица — справа проступит A⁻¹.',
        reward: 150,
    },
    solve: {
        title: 'Решение',
        hint: 'Доведите левый блок до единичного — в правом столбце будет ответ x.',
        reward: 150,
    },
};

export const makeDaemon = (type: DaemonType): Daemon => ({
    id: type,
    ...DAEMON_META[type],
    type,
});

/**
 * Проверка одной цели против текущего состояния матрицы.
 *
 * Формы считаются по коэффициентной части (первые layout.size столбцов):
 * у расширенной матрицы правый блок «едет следом» за операциями и не должен
 * влиять на то, ступенчата ли матрица.
 */
export const checkDaemon = (cells: Cells, daemon: Daemon, layout: BreachLayout): boolean => {
    const n = layout.size;
    switch (daemon.type) {
        case 'ref':     return isREF(cells, n);
        case 'rref':    return isRREF(cells, n);
        case 'inverse': return isIdentityBlock(cells, 0, n);
        case 'solve':   return extractSolution(cells, n) !== null;
    }
};
