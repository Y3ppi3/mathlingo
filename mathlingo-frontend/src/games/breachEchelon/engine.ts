// src/games/breachEchelon/engine.ts
//
// Машина состояний «Взлома: Эшелон». Чистая и иммутабельная: каждое действие
// возвращает НОВОЕ состояние, исходное не трогается. Компонент только рисует
// состояние и дёргает эти функции — вся математика и все правила здесь.
//
// Режим показа — live-preview: матрица пересчитывается сразу после клика по
// токену. Ошибку видно немедленно, и «порядок операций важен» игрок узнаёт из
// матрицы перед собой, а не из экрана поражения (открытый вопрос №3 роадмапа).
//
// Никаких импортов React/DOM.
import { Cells, RowOp, applyRowOp } from '../matrix/rowOps';
import { BreachLayout, Daemon, checkDaemon } from './daemons';
import { BreachLevel, BreachToken } from './generator';

export interface PlayToken extends BreachToken {
    /** Скрытый токен вскрыт сканом — параметр виден. */
    scanned: boolean;
    /** Токен уже использован: каждый токен одноразовый. */
    used: boolean;
}

export type BreachStatus = 'playing' | 'won' | 'exhausted';

export interface BreachState {
    layout: BreachLayout;
    daemons: Daemon[];
    cells: Cells;
    tokens: PlayToken[];
    /** Порядок применённых операций — для телеметрии и экрана итога. */
    log: RowOp[];
    movesUsed: number;
    bufferLimit: number;
    scansUsed: number;
    scanLimit: number;
    /** daemonId -> номер хода, на котором цель закрылась. */
    completed: Record<string, number>;
    /** Цели, закрывшиеся последним ходом — UI подсвечивает их разово. */
    justCompleted: string[];
    status: BreachStatus;
}

export const createState = (level: BreachLevel): BreachState => ({
    layout: level.layout,
    daemons: level.daemons,
    cells: level.initial,
    tokens: level.tokens.map((t) => ({ ...t, scanned: !t.hidden, used: false })),
    log: [],
    movesUsed: 0,
    bufferLimit: level.bufferLimit,
    scansUsed: 0,
    scanLimit: level.scanLimit,
    completed: {},
    justCompleted: [],
    status: 'playing',
});

export const movesLeft = (state: BreachState): number => state.bufferLimit - state.movesUsed;
export const scansLeft = (state: BreachState): number => state.scanLimit - state.scansUsed;

/** Незакрытые цели — их проверяем после каждого хода. */
export const openDaemons = (state: BreachState): Daemon[] =>
    state.daemons.filter((d) => state.completed[d.id] === undefined);

export const completedCount = (state: BreachState): number => Object.keys(state.completed).length;

/** Набранные очки = сумма наград закрытых целей. */
export const score = (state: BreachState): number =>
    state.daemons.reduce((sum, d) => (state.completed[d.id] !== undefined ? sum + d.reward : sum), 0);

/**
 * Звёзды за заход: все цели — 3, половина и больше — 2, хотя бы одна — 1.
 * Ноль целей звёзд не даёт, но это не «проигрыш с наказанием»: экран итога
 * говорит, какая цель была ближе всего, и предлагает переиграть.
 */
export const starsForRun = (state: BreachState): 0 | 1 | 2 | 3 => {
    const done = completedCount(state);
    const total = state.daemons.length;
    if (done === 0) return 0;
    if (done >= total) return 3;
    return done * 2 >= total ? 2 : 1;
};

const findToken = (state: BreachState, tokenId: string): PlayToken | undefined =>
    state.tokens.find((t) => t.id === tokenId);

/** Токен можно применить, если он не израсходован и в буфере остался ход. */
export const canApply = (state: BreachState, tokenId: string): boolean => {
    if (state.status !== 'playing') return false;
    const token = findToken(state, tokenId);
    return token !== undefined && !token.used && movesLeft(state) > 0;
};

/** Сканировать можно только нераскрытый неиспользованный токен при наличии сканов. */
export const canScan = (state: BreachState, tokenId: string): boolean => {
    if (state.status !== 'playing') return false;
    const token = findToken(state, tokenId);
    return token !== undefined && !token.used && !token.scanned && scansLeft(state) > 0;
};

/**
 * Скан вскрывает параметр токена и НЕ тратит ход буфера — ответ на открытый
 * вопрос №2 роадмапа. При буфере в 5–7 ходов скан «за ход» конкурировал бы
 * напрямую с решением: оптимальной стратегией стало бы «никогда не сканируй,
 * играй вслепую», и вся механика скрытых токенов оказалась бы мёртвой.
 * Поэтому сканы — отдельный маленький ресурс (2 на уровень).
 */
export const scanToken = (state: BreachState, tokenId: string): BreachState => {
    if (!canScan(state, tokenId)) return state;
    return {
        ...state,
        scansUsed: state.scansUsed + 1,
        tokens: state.tokens.map((t) => (t.id === tokenId ? { ...t, scanned: true } : t)),
        justCompleted: [],
    };
};

/**
 * Применяет токен к матрице и пересчитывает цели.
 *
 * Скрытый несканированный токен применяется как есть и раскрывается по факту:
 * сыграть вслепую — законный (и иногда правильный) риск, а не ошибка ввода.
 */
export const applyToken = (state: BreachState, tokenId: string): BreachState => {
    if (!canApply(state, tokenId)) return state;
    const token = findToken(state, tokenId)!;

    const cells = applyRowOp(state.cells, token.op);
    const movesUsed = state.movesUsed + 1;

    const completed = { ...state.completed };
    const justCompleted: string[] = [];
    for (const daemon of state.daemons) {
        if (completed[daemon.id] === undefined && checkDaemon(cells, daemon, state.layout)) {
            completed[daemon.id] = movesUsed;
            justCompleted.push(daemon.id);
        }
    }

    const tokens = state.tokens.map((t) =>
        t.id === tokenId ? { ...t, used: true, scanned: true } : t,
    );

    const allDone = Object.keys(completed).length === state.daemons.length;
    const canContinue = movesUsed < state.bufferLimit && tokens.some((t) => !t.used);

    return {
        ...state,
        cells,
        tokens,
        log: [...state.log, token.op],
        movesUsed,
        completed,
        justCompleted,
        status: allDone ? 'won' : canContinue ? 'playing' : 'exhausted',
    };
};

/**
 * Досрочное завершение: игрок забирает то, что уже закрыл, не тратя остаток
 * буфера. Нужен, чтобы «закрыть короткую цель и уйти» было настоящим
 * решением, а не формальностью — иначе выбор из раздела 2 роадмапа
 * («забрать сейчас или рискнуть») существует только на словах.
 */
export const cashOut = (state: BreachState): BreachState =>
    state.status === 'playing' ? { ...state, status: 'exhausted', justCompleted: [] } : state;
