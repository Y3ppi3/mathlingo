// src/games/breachEchelon/breachEchelon.test.ts
//
// Тесты «Взлома: Эшелон». Главное, что здесь проверяется, — обещания
// генератора: уровень разрешим, короткая цель является честным ПРЕФИКСОМ
// длинной, а стартовая матрица не засчитывается сама по себе. Если эти
// инварианты сломаются, игрок упрётся в непроходимый уровень — а заметить это
// в UI можно только вручную.
import { describe, expect, it } from 'vitest';
import { frFormat } from '../matrix/fraction';
import { applyRowOp, rowOpKey } from '../matrix/rowOps';
import { checkDaemon } from './daemons';
import { generateLevel, type LevelSpec } from './generator';
import { BREACH_LEVELS, BREACH_LEVEL_SPECS, getLevelById, getNextLevelId } from './levels';
import {
    applyToken, canApply, canScan, cashOut, completedCount, createState,
    movesLeft, openDaemons, scanToken, scansLeft, score, starsForRun,
} from './engine';

/** Проигрывает эталонный путь уровня целиком. */
const playSolution = (level: (typeof BREACH_LEVELS)[number]) => {
    let state = createState(level);
    for (const op of level.solution) {
        const key = rowOpKey(op);
        const token = state.tokens.find((t) => !t.used && rowOpKey(t.op) === key);
        expect(token, `в пуле нет токена для ${key}`).toBeDefined();
        state = applyToken(state, token!.id);
    }
    return state;
};

describe('генератор уровней', () => {
    it('собирает все пять уровней', () => {
        expect(BREACH_LEVELS).toHaveLength(5);
        expect(BREACH_LEVELS.map((l) => l.level_id)).toEqual(['be-1', 'be-2', 'be-3', 'be-4', 'be-5']);
    });

    it.each(BREACH_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: стартовая матрица не удовлетворяет ни одной цели',
        (_id, level) => {
            for (const daemon of level.daemons) {
                expect(checkDaemon(level.initial, daemon, level.layout)).toBe(false);
            }
        },
    );

    it.each(BREACH_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: эталонный путь закрывает все цели',
        (_id, level) => {
            const state = playSolution(level);
            expect(completedCount(state)).toBe(level.daemons.length);
            expect(state.status).toBe('won');
        },
    );

    it.each(BREACH_LEVELS.filter((l) => l.daemons.length > 1).map((l) => [l.level_id, l] as const))(
        '%s: «ступень» закрывается строго раньше финальной цели',
        (_id, level) => {
            const state = playSolution(level);
            const refStep = state.completed['ref'];
            expect(refStep).toBeGreaterThan(0);
            for (const daemon of level.daemons) {
                if (daemon.id === 'ref') continue;
                expect(state.completed[daemon.id]).toBeGreaterThan(refStep);
            }
        },
    );

    it.each(BREACH_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: буфер больше пара ровно на запас, и токенов хватает',
        (_id, level) => {
            expect(level.par).toBe(level.solution.length);
            expect(level.bufferLimit).toBeGreaterThan(level.par);
            expect(level.tokens.length).toBeGreaterThan(level.par);
        },
    );

    it.each(BREACH_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: скрытых токенов ровно по спецификации, и сканов хватает их вскрыть',
        (_id, level) => {
            const spec = BREACH_LEVEL_SPECS.find((s) => s.level_id === level.level_id)!;
            const hidden = level.tokens.filter((t) => t.hidden).length;
            expect(hidden).toBe(Math.floor(level.tokens.length * spec.hiddenRatio));
            if (hidden > 0) expect(level.scanLimit).toBeGreaterThan(0);
        },
    );

    it('дроби в стартовой матрице остаются счётными в уме', () => {
        for (const level of BREACH_LEVELS) {
            for (const row of level.initial) {
                for (const cell of row) {
                    const text = frFormat(cell);
                    expect(text.length, `слишком страшное число ${text} в ${level.level_id}`).toBeLessThanOrEqual(6);
                }
            }
        }
    });

    // Независимый перебор: намеренно НЕ используем внутренний поиск
    // генератора, иначе тест повторял бы проверяемый код и обе ошибки
    // совпали бы. Ровно этот сценарий один раз и всплыл при отладке —
    // уровень с паром 3 закрывался одной перестановкой из пула.
    const solvableIn = (
        level: (typeof BREACH_LEVELS)[number],
        daemonId: string,
        maxDepth: number,
    ): boolean => {
        const daemon = level.daemons.find((d) => d.id === daemonId)!;
        const ops = level.tokens.map((t) => t.op);
        const used = new Array<boolean>(ops.length).fill(false);
        const walk = (cells: typeof level.initial, depth: number): boolean => {
            if (depth === 0) return false;
            for (let i = 0; i < ops.length; i++) {
                if (used[i]) continue;
                used[i] = true;
                const next = applyRowOp(cells, ops[i]);
                const hit = checkDaemon(next, daemon, level.layout) || walk(next, depth - 1);
                used[i] = false;
                if (hit) return true;
            }
            return false;
        };
        return walk(level.initial, maxDepth);
    };

    it.each(BREACH_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: пар настоящий — финальную цель нельзя закрыть быстрее',
        (_id, level) => {
            const final = level.daemons[level.daemons.length - 1];
            const depth = Math.min(level.par - 1, 4);
            expect(solvableIn(level, final.id, depth)).toBe(false);
        },
    );

    it.each(BREACH_LEVELS.filter((l) => l.daemons.length > 1).map((l) => [l.level_id, l] as const))(
        '%s: «ступень» не достаётся одним ходом',
        (_id, level) => {
            expect(solvableIn(level, 'ref', 1)).toBe(false);
        },
    );

    it('сборка всех уровней укладывается в бюджет времени', () => {
        // BREACH_LEVELS строятся при импорте модуля, то есть внутри загрузки
        // страницы игры. Если контроль качества станет отбраковывать почти
        // все seed'ы, это превратится в заметную задержку — ловим здесь.
        const started = performance.now();
        BREACH_LEVEL_SPECS.forEach(({ seed, ...spec }) => generateLevel(spec as LevelSpec, seed));
        expect(performance.now() - started).toBeLessThan(1000);
    });

    it('детерминирован: один seed — один и тот же уровень', () => {
        const spec = BREACH_LEVEL_SPECS.find((s) => s.level_id === 'be-3')!;
        const { seed, ...rest } = spec;
        const a = generateLevel(rest as LevelSpec, seed);
        const b = generateLevel(rest as LevelSpec, seed);
        expect(a.initial.map((r) => r.map(frFormat))).toEqual(b.initial.map((r) => r.map(frFormat)));
        expect(a.tokens.map((t) => rowOpKey(t.op))).toEqual(b.tokens.map((t) => rowOpKey(t.op)));
    });

    it('генератор устойчив на широком диапазоне seed', () => {
        const spec = BREACH_LEVEL_SPECS.find((s) => s.level_id === 'be-4')!;
        // Спека несёт свой seed, но generateLevel его не читает — берём seed
        // из цикла, чтобы прогнать генератор по независимому диапазону.
        for (let s = 1; s <= 25; s++) {
            const level = generateLevel(spec, s * 101);
            // Ключевое обещание: путь действительно решает уровень.
            let cells = level.initial;
            for (const op of level.solution) cells = applyRowOp(cells, op);
            for (const daemon of level.daemons) {
                expect(checkDaemon(cells, daemon, level.layout)).toBe(true);
            }
        }
    });

    it('[A|I]: правый блок стартует ровно единичной матрицей', () => {
        const level = getLevelById('be-4')!;
        const n = level.layout.size;
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
                expect(frFormat(level.initial[i][n + j])).toBe(i === j ? '1' : '0');
            }
        }
    });
});

describe('машина состояний', () => {
    const level = getLevelById('be-3')!;

    it('стартовое состояние согласовано с уровнем', () => {
        const state = createState(level);
        expect(movesLeft(state)).toBe(level.bufferLimit);
        expect(scansLeft(state)).toBe(level.scanLimit);
        expect(openDaemons(state)).toHaveLength(level.daemons.length);
        expect(score(state)).toBe(0);
        expect(starsForRun(state)).toBe(0);
    });

    it('токен одноразовый', () => {
        const state = createState(level);
        const id = state.tokens[0].id;
        const after = applyToken(state, id);
        expect(canApply(after, id)).toBe(false);
        expect(applyToken(after, id)).toBe(after); // повтор ничего не меняет
    });

    it('скан вскрывает токен и НЕ тратит ход буфера', () => {
        const state = createState(level);
        const hidden = state.tokens.find((t) => t.hidden);
        expect(hidden, 'на be-3 должен быть скрытый токен').toBeDefined();
        const after = scanToken(state, hidden!.id);
        expect(after.tokens.find((t) => t.id === hidden!.id)!.scanned).toBe(true);
        expect(movesLeft(after)).toBe(movesLeft(state)); // буфер не тронут
        expect(scansLeft(after)).toBe(scansLeft(state) - 1);
    });

    it('скрытый токен можно сыграть вслепую — это риск, а не ошибка ввода', () => {
        const state = createState(level);
        const hidden = state.tokens.find((t) => t.hidden)!;
        expect(canApply(state, hidden.id)).toBe(true);
        const after = applyToken(state, hidden.id);
        expect(after.movesUsed).toBe(1);
        expect(after.tokens.find((t) => t.id === hidden.id)!.scanned).toBe(true);
    });

    it('сканы исчерпываются', () => {
        let state = createState(level);
        for (const token of state.tokens.filter((t) => t.hidden)) {
            if (canScan(state, token.id)) state = scanToken(state, token.id);
        }
        expect(scansLeft(state)).toBeGreaterThanOrEqual(0);
        const stillHidden = state.tokens.find((t) => !t.scanned && !t.used);
        if (stillHidden) expect(canScan(state, stillHidden.id)).toBe(scansLeft(state) > 0);
    });

    it('исчерпанный буфер завершает заход', () => {
        let state = createState(level);
        let guard = 0;
        while (state.status === 'playing' && guard++ < 50) {
            const token = state.tokens.find((t) => !t.used)!;
            state = applyToken(state, token.id);
        }
        expect(state.status === 'won' || state.status === 'exhausted').toBe(true);
        expect(state.movesUsed).toBeLessThanOrEqual(level.bufferLimit);
    });

    it('порядок операций важен: обратный путь целей не закрывает', () => {
        // Некоммутативность — обучающее ядро игры. Проигрываем эталонный путь
        // задом наперёд: те же токены, другой порядок — результат другой.
        let state = createState(level);
        for (const op of [...level.solution].reverse()) {
            const key = rowOpKey(op);
            const token = state.tokens.find((t) => !t.used && rowOpKey(t.op) === key);
            if (!token) break;
            state = applyToken(state, token.id);
        }
        expect(state.status).not.toBe('won');
    });

    it('звёзды растут по числу закрытых целей', () => {
        const won = playSolution(level);
        expect(starsForRun(won)).toBe(3);
        expect(score(won)).toBe(level.daemons.reduce((s, d) => s + d.reward, 0));
    });

    it('досрочный выход фиксирует то, что уже закрыто', () => {
        const state = cashOut(createState(level));
        expect(state.status).toBe('exhausted');
        expect(state.movesUsed).toBe(0);
        // Повторный вызов на завершённом заходе — no-op.
        expect(cashOut(state)).toBe(state);
    });

    it('после победы новые ходы не принимаются', () => {
        const won = playSolution(level);
        const token = won.tokens.find((t) => !t.used);
        if (token) {
            expect(canApply(won, token.id)).toBe(false);
            expect(applyToken(won, token.id)).toBe(won);
        }
    });
});

describe('навигация по уровням', () => {
    it('getNextLevelId ведёт по цепочке и заканчивается', () => {
        expect(getNextLevelId('be-1')).toBe('be-2');
        expect(getNextLevelId('be-5')).toBeUndefined();
        expect(getNextLevelId('нет-такого')).toBeUndefined();
    });
});
