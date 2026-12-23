// src/components/games/GaussJordanGame.tsx
//
// UI игры «Побег Гаусса-Жордана» (Фаза 2 + крючок Фазы 2.5). Один уровень:
// игрок элементарными операциями над строками превращает левый блок [A|I] в
// единичную матрицу, после чего в правом блоке проступает A⁻¹.
//
// Крючок — «гольф»: решить как можно короче. Чтобы это ощущалось игрой, а не
// редукцией матрицы, добавлены (а) видимый прогресс — столбцы «защёлкиваются»
// зелёным по мере решения, (б) празднование результата относительно пара и
// личного рекорда, (в) вводный экран «как играть» (fix «непонятно как»).
//
// Вся математика — в чистом движке src/games/gaussJordan. Компонент не ходит
// в API сам: телеметрию/прогресс дёргает страница через onMove/onComplete.
import { useMemo, useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import {
    Board, buildAugmented, combineRows, isSolved, rightBlock, scaleRow, solvedColumns, swapRows,
} from '../../games/gaussJordan/engine';
import { fr, frFormat, frIsZero, type Frac } from '../../games/gaussJordan/fraction';
import { starsForMoves } from '../../games/gaussJordan/solver';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';

export type RowOpType = 'combine' | 'scale' | 'swap';

export interface GaussJordanLevelProp {
    level_id: string;
    title: string;
    matrix: number[][];
    par: number;
}

interface GaussJordanGameProps {
    level: GaussJordanLevelProp;
    bestStars?: number;
    bestMetric?: number | null; // прошлый рекорд по ходам (для «гольфа»)
    hasNextLevel?: boolean;
    onMove?: (opType: RowOpType) => void;
    onComplete?: (result: { moves: number; stars: 1 | 2 | 3; timeMs: number }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Показываем вводный экран один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

const QUICK_FACTORS: Array<[number, number]> = [
    [1, 2], [1, 3], [2, 1], [3, 1], [-1, 1], [-1, 2], [-2, 1],
];

const MODE_LABEL: Record<RowOpType, string> = {
    combine: 'Сложить',
    scale: 'Умножить',
    swap: 'Поменять',
};

const rowLabel = (i: number) => `R${i + 1}`;

/**
 * Проводка первого уровня. Строки недоступны, пока не выбрана операция, —
 * поэтому порядок «Умножить → R1 → 1/2» показывается шаг за шагом, а после
 * хода подсвечивается следующий ненулевой элемент левого блока. Шаг
 * выводится из доски и выбора, так что отмена хода откатывает и подсказку.
 */
const COACH_LEVEL_ID = 'gj-1';
type CoachStep = 'op' | 'row' | 'factor' | 'next';
const sameBoard = (a: Board, b: Board) =>
    a.rows.every((row, i) => row.every((cell, j) => frFormat(cell) === frFormat(b.rows[i][j])));

const GaussJordanGame = ({
    level, bestMetric, hasNextLevel, onMove, onComplete, onExit, onNextLevel,
}: GaussJordanGameProps) => {
    const initialBoard = useMemo(() => buildAugmented(level.matrix), [level.matrix]);
    const n = initialBoard.size;

    const [board, setBoard] = useState<Board>(initialBoard);
    const [history, setHistory] = useState<Board[]>([]);
    const [moves, setMoves] = useState(0);

    const [mode, setMode] = useState<RowOpType | null>(null);
    const [target, setTarget] = useState<number | null>(null);
    const [source, setSource] = useState<number | null>(null);

    const [num, setNum] = useState('');
    const [den, setDen] = useState('');

    const [showIntro, setShowIntro] = useState(!introSeenThisSession);

    const [coachHidden, setCoachHidden] = useState(false);
    const [flash, setFlash] = useState<string | null>(null);
    const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const startRef = useRef<number>(Date.now());
    const completedRef = useRef(false);
    const [solvedResult, setSolvedResult] = useState<{ moves: number; stars: 1 | 2 | 3 } | null>(null);

    const solved = solvedColumns(board);
    const solvedCount = solved.filter(Boolean).length;

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startRef.current = Date.now(); // не штрафуем время за чтение правил
    };

    const showFlash = (msg: string) => {
        setFlash(msg);
        if (flashTimer.current) clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => setFlash(null), 1100);
    };

    const resetSelection = () => {
        setTarget(null);
        setSource(null);
        setNum('');
        setDen('');
    };

    const pickMode = (m: RowOpType) => {
        setMode((prev) => (prev === m ? null : m));
        resetSelection();
    };

    const applyBoard = (next: Board, opType: RowOpType) => {
        const before = solvedCount;
        setHistory((h) => [...h, board]);
        setBoard(next);
        setMoves((m) => m + 1);
        onMove?.(opType);
        resetSelection();

        const nextSolved = solvedColumns(next);
        const nowSolved = nextSolved.filter(Boolean).length;

        if (isSolved(next) && !completedRef.current) {
            completedRef.current = true;
            const finalMoves = moves + 1;
            const stars = starsForMoves(finalMoves, level.par);
            setSolvedResult({ moves: finalMoves, stars });
            onComplete?.({ moves: finalMoves, stars, timeMs: Date.now() - startRef.current });
        } else if (nowSolved > before) {
            // Защёлкнулся новый столбец — маленькая победа по пути.
            showFlash(nowSolved === 1 ? '✓ Первый столбец закрыт!' : `✓ Столбцов закрыто: ${nowSolved} из ${n}`);
        }
    };

    const buildFactor = (chip?: [number, number]): Frac | null => {
        if (chip) return fr(chip[0], chip[1]);
        const nRaw = num.trim();
        const dRaw = den.trim() === '' ? '1' : den.trim();
        if (!/^-?\d+$/.test(nRaw) || !/^-?\d+$/.test(dRaw)) return null;
        const d = parseInt(dRaw, 10);
        if (d === 0) return null;
        return fr(parseInt(nRaw, 10), d);
    };

    const handleRowTap = (row: number) => {
        if (solvedResult || !mode) return;

        if (mode === 'swap') {
            if (target === null) setTarget(row);
            else if (row !== target) applyBoard(swapRows(board, target, row), 'swap');
            return;
        }

        if (target === null) {
            setTarget(row);
            return;
        }
        if (mode === 'combine' && source === null) {
            if (row === target) return;
            setSource(row);
        }
    };

    const applyWithFactor = (chip?: [number, number]) => {
        if (target === null) return;
        const factor = buildFactor(chip);
        if (factor === null) return;

        if (mode === 'scale') {
            if (frIsZero(factor)) return;
            applyBoard(scaleRow(board, target, factor), 'scale');
        } else if (mode === 'combine' && source !== null) {
            applyBoard(combineRows(board, target, source, factor), 'combine');
        }
    };

    const undo = () => {
        if (history.length === 0 || solvedResult) return;
        const prev = history[history.length - 1];
        setHistory((h) => h.slice(0, -1));
        setBoard(prev);
        setMoves((m) => Math.max(0, m - 1));
        resetSelection();
    };

    const restart = () => {
        setBoard(initialBoard);
        setHistory([]);
        setMoves(0);
        setMode(null);
        resetSelection();
        setSolvedResult(null);
        completedRef.current = false;
        startRef.current = Date.now();
        setFlash(null);
    };

    const needsFactor =
        !solvedResult && mode !== 'swap' && mode !== null && target !== null &&
        (mode === 'scale' || (mode === 'combine' && source !== null));

    const hint = (() => {
        if (solvedResult) return 'Готово!';
        if (!mode) return 'Сначала выберите операцию — строки станут доступны после неё';
        if (mode === 'swap') {
            return target === null ? 'Выберите первую строку' : 'Выберите вторую строку для обмена';
        }
        if (target === null) return `${MODE_LABEL[mode]}: выберите строку-приёмник`;
        if (mode === 'combine' && source === null) return 'Выберите строку-источник';
        if (mode === 'combine') return `${rowLabel(target)} += k · ${rowLabel(source!)} — задайте k`;
        return `${rowLabel(target)} × k — задайте множитель k`;
    })();

    const cellClass = (rowIdx: number, colIdx: number) => {
        const isRight = colIdx >= n;
        const colSolved = !isRight && solved[colIdx];
        const base = 'flex items-center justify-center h-11 min-w-[3rem] px-2 text-sm font-mono rounded-lg border transition-all';
        let tint: string;
        if (colSolved) {
            tint = 'bg-feather/10 border-feather/50 text-feather-shade dark:text-feather';
        } else if (isRight) {
            tint = 'bg-brand/5 border-brand/20 text-brand dark:text-brand-light';
        } else {
            tint = 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100';
        }
        const highlight =
            rowIdx === target ? ' ring-2 ring-brand'
                : rowIdx === source ? ' ring-2 ring-bee'
                    : '';
        return `${base} ${tint}${highlight}`;
    };

    const rowSelectable = !solvedResult && mode !== null;

    const coachBoard = useMemo(
        () => (level.level_id === COACH_LEVEL_ID ? scaleRow(initialBoard, 0, fr(1, 2)) : null),
        [level.level_id, initialBoard],
    );
    const coach: CoachStep | null = (() => {
        if (!coachBoard || coachHidden || solvedResult) return null;
        if (sameBoard(board, initialBoard)) {
            if (mode === null) return 'op';
            if (mode === 'scale' && target === null) return 'row';
            if (mode === 'scale' && target === 0) return 'factor';
            return null; // свернули с показанного пути — не мешаем
        }
        return sameBoard(board, coachBoard) ? 'next' : null;
    })();
    const COACH_TEXT: Record<CoachStep, string> = {
        op: 'Шаг 1 из 3. Сначала операция, потом строка: нажмите «Умножить» — строки R1 и R2 станут доступны.',
        row: 'Шаг 2 из 3. Выберите R1 — меняться будет вся строка, и слева, и справа от черты.',
        factor: 'Шаг 3 из 3. Множитель 1/2: 2 × 1/2 = 1 — в левом верхнем углу встанет единица. Вся строка R1 умножится на 1/2.',
        next: 'Готово: в углу 1. Под первой единицей уже стоит 0 — его не трогаем. Следующий ненулевой элемент слева — 1/2 над второй единицей: обнулите его через «Сложить».',
    };

    const beatPar = solvedResult && solvedResult.moves <= level.par;
    const newRecord = solvedResult && (bestMetric == null || solvedResult.moves < bestMetric);

    return (
        <div className="max-w-xl mx-auto">
            {/* Вводный экран «как играть» */}
            {/* Проводка появляется только после интро: пока правила на экране,
                вести за руку не по чему. */}
            {/* На первом уровне ведёт свой пошаговый тренер (gj-coach) с теми же
                шагами — общая карточка «Первый ход» его бы дублировала и на
                телефоне отодвигала матрицу и «Умножить» за экран. */}
            {!showIntro && !coachBoard && <FirstMoveHint gameId="gauss_jordan" />}
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Как играть</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">🎯 Цель:</span> сделать левый блок единичной матрицей (1 по диагонали, 0 вокруг). Тогда справа сама появится обратная матрица.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🕹 Операции над строками:</span></p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li><b>Умножить</b> строку на число</li>
                            <li><b>Сложить</b>: к одной строке прибавить другую × число</li>
                            <li><b>Поменять</b> две строки местами</li>
                        </ul>
                        <p><span className="font-medium text-gray-900 dark:text-white">🏁 Гольф:</span> чем меньше ходов, тем больше звёзд. Столбцы загораются зелёным, когда «закрыты».</p>
                        <p className="text-gray-500 dark:text-gray-400">Подсказка: обычно первый ход — сделать верхний-левый элемент единицей.</p>
                    </div>
                    {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                    <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                        <FirstMoveSteps gameId="gauss_jordan" />
                    </div>

                    <TeachesNote gameId="gauss_jordan" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            Понятно, поехали
                        </button>
                    </RulesFooter>
                </RulesModal>
            )}

            {/* Верхняя панель */}
            <div className="flex items-center justify-between mb-3">
                <button
                    type="button"
                    onClick={() => onExit?.(!!solvedResult)}
                    className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                >
                    ← К уровням
                </button>
                <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <span>Ходов: <span className="font-semibold text-gray-900 dark:text-white">{moves}</span></span>
                    <span>·</span>
                    <span>пар {level.par}</span>
                    {typeof bestMetric === 'number' && (
                        <span className="text-gray-400 dark:text-gray-500">· рекорд {bestMetric}</span>
                    )}
                    <button
                        type="button"
                        onClick={() => setShowIntro(true)}
                        aria-label="Как играть"
                        className="h-11 w-11 -my-2.5 sm:my-0 sm:h-6 sm:w-6 shrink-0 rounded-full border-2 border-gray-200 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:border-brand hover:text-brand transition-colors"
                    >
                        ?
                    </button>
                </div>
            </div>

            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">{level.title}</h2>

            {/* Цель + прогресс по столбцам (всегда на виду) */}
            <div className="mb-3 flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700">
                <span className="text-sm text-gray-600 dark:text-gray-300">
                    🎯 Левый блок → единичная матрица. Короче = больше звёзд.
                </span>
                <span className="flex items-center gap-1 shrink-0" aria-label={`Закрыто столбцов: ${solvedCount} из ${n}`}>
                    {solved.map((s, j) => (
                        <span
                            key={j}
                            className={`w-3 h-3 rounded-sm ${s ? 'bg-feather' : 'bg-gray-300 dark:bg-gray-600'} transition-colors`}
                        />
                    ))}
                </span>
            </div>

            {/* Доска [A | I] */}
            <div className="p-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <div className="space-y-2">
                    {board.rows.map((row, i) => (
                        <div
                            key={i}
                            data-testid={`gj-row-${i}`}
                            data-active={i === target || (coach === 'row' && i === 0) ? 'true' : undefined}
                            className={`flex items-center gap-2 rounded-xl transition-colors ${
                                i === target || (coach === 'row' && i === 0)
                                    ? 'bg-brand/10 ring-2 ring-brand ring-offset-2 ring-offset-gray-50 dark:ring-offset-gray-900'
                                    : ''
                            }`}
                        >
                            <button
                                type="button"
                                data-coach={coach === 'row' && i === 0 ? 'true' : undefined}
                                disabled={!rowSelectable}
                                onClick={() => handleRowTap(i)}
                                className={`w-11 h-11 shrink-0 rounded-lg text-sm font-semibold transition-colors ${
                                    rowSelectable
                                        ? 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-300 dark:hover:bg-gray-600 cursor-pointer'
                                        : 'bg-gray-100 dark:bg-gray-800 text-gray-400 dark:text-gray-600'
                                } ${i === target ? 'ring-2 ring-brand' : i === source ? 'ring-2 ring-bee' : ''}${
                                    coach === 'row' && i === 0 ? ' ring-4 ring-bee animate-pulse' : ''
                                }`}
                            >
                                {rowLabel(i)}
                            </button>
                            <div className="flex items-center gap-1.5">
                                {row.map((cell, j) => (
                                    <div key={j} className="flex items-center">
                                        {j === n && <div className="w-px h-8 bg-gray-300 dark:bg-gray-600 mx-1.5" aria-hidden="true" />}
                                        <div
                                            data-cell={`${i}-${j}`}
                                            data-coach-target={coach === 'next' && i === 0 && j === 1 ? 'true' : undefined}
                                            className={`${cellClass(i, j)}${
                                                coach === 'next' && i === 0 && j === 1 ? ' ring-4 ring-bee bg-bee/20 font-bold' : ''
                                            }`}
                                            onClick={() => rowSelectable && handleRowTap(i)}
                                        >
                                            {frFormat(cell)}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {coach && (
                <div data-testid="gj-coach" role="status" className="mt-3 p-3 rounded-2xl border-2 border-bee bg-bee/10 text-sm text-gray-800 dark:text-gray-100">
                    <div className="flex items-start justify-between gap-3">
                        <span>{COACH_TEXT[coach]}</span>
                        <button
                            type="button"
                            data-testid="gj-coach-hide"
                            onClick={() => setCoachHidden(true)}
                            className="-my-3 -mr-2 inline-flex min-h-11 shrink-0 items-center px-2 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                        >
                            скрыть ✕
                        </button>
                    </div>
                </div>
            )}

            {/* Фидбэк «столбец закрыт» / подсказка шага */}
            {!solvedResult && (
                <div className="mt-4 text-sm text-center min-h-[1.25rem]">
                    {flash
                        ? <span className="text-feather-shade dark:text-feather font-bold">{flash}</span>
                        : <span className="text-gray-600 dark:text-gray-300">{hint}</span>}
                </div>
            )}

            {/* Пикер множителя */}
            {needsFactor && (
                <div className="mt-3 p-3 rounded-2xl border-2 border-brand/30 bg-brand/5">
                    <div className="flex flex-wrap gap-2 justify-center">
                        {QUICK_FACTORS.map(([qn, qd]) => (
                            <button
                                key={`${qn}/${qd}`}
                                type="button"
                                data-coach={coach === 'factor' && qn === 1 && qd === 2 ? 'true' : undefined}
                                onClick={() => applyWithFactor([qn, qd])}
                                className={`${coach === 'factor' && qn === 1 && qd === 2 ? 'ring-4 ring-bee animate-pulse ' : ''}px-3 h-10 rounded-xl bg-white dark:bg-gray-800 border-2 border-gray-200 dark:border-gray-700 text-sm font-mono text-gray-800 dark:text-gray-100 hover:border-brand transition-colors`}
                            >
                                {qd === 1 ? `${qn}` : `${qn}/${qd}`}
                            </button>
                        ))}
                    </div>
                    <div className="flex items-center gap-2 justify-center mt-3">
                        <input
                            inputMode="numeric"
                            value={num}
                            onChange={(e) => setNum(e.target.value)}
                            placeholder="a"
                            className="w-14 h-10 text-center rounded-xl border-2 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand"
                        />
                        <span className="text-gray-400">/</span>
                        <input
                            inputMode="numeric"
                            value={den}
                            onChange={(e) => setDen(e.target.value)}
                            placeholder="b"
                            className="w-14 h-10 text-center rounded-xl border-2 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand"
                        />
                        <button
                            type="button"
                            onClick={() => applyWithFactor()}
                            className="btn-3d h-10 px-4 bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm focus-visible:ring-brand-light"
                        >
                            Применить
                        </button>
                    </div>
                </div>
            )}

            {/* Панель операций */}
            {!solvedResult && (
                <div className="mt-4 grid grid-cols-3 gap-2">
                    {(['combine', 'scale', 'swap'] as RowOpType[]).map((m) => (
                        <button
                            key={m}
                            type="button"
                            data-coach={coach === 'op' && m === 'scale' ? 'true' : undefined}
                            onClick={() => pickMode(m)}
                            className={`h-11 rounded-2xl text-sm font-bold border-2 transition-colors ${
                                coach === 'op' && m === 'scale' ? 'ring-4 ring-bee animate-pulse ' : ''
                            }${
                                mode === m
                                    ? 'border-brand bg-brand/10 text-brand dark:text-brand-light'
                                    : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:border-brand dark:hover:border-brand'
                            }`}
                        >
                            {MODE_LABEL[m]}
                        </button>
                    ))}
                </div>
            )}

            {/* Undo / Reset */}
            {!solvedResult && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                    <button
                        type="button"
                        onClick={undo}
                        disabled={history.length === 0}
                        className="h-10 rounded-xl text-sm text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-40 transition-colors"
                    >
                        ↩ Отменить ход
                    </button>
                    <button
                        type="button"
                        onClick={restart}
                        className="h-10 rounded-xl text-sm text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
                    >
                        ⟲ Сброс
                    </button>
                </div>
            )}

            {/* Экран победы */}
            {solvedResult && (
                <div className="mt-6 p-6 rounded-3xl border-2 border-feather/40 bg-feather/5 text-center animate-pop-in">
                    <div className="text-3xl mb-2 text-bee">{'★'.repeat(solvedResult.stars)}{'☆'.repeat(3 - solvedResult.stars)}</div>
                    <div className="font-extrabold text-gray-900 dark:text-white">
                        Решено за {solvedResult.moves} {solvedResult.moves === 1 ? 'ход' : 'ходов'}
                    </div>
                    <div className="text-sm mt-1">
                        {beatPar
                            ? <span className="text-feather-shade dark:text-feather font-bold">🎉 Короче некуда — идеально!</span>
                            : newRecord
                                ? <span className="text-feather-shade dark:text-feather font-bold">🏆 Новый личный рекорд!</span>
                                : <span className="text-gray-500 dark:text-gray-400">Пар уровня: {level.par}{typeof bestMetric === 'number' ? ` · твой рекорд: ${bestMetric}` : ''}</span>}
                    </div>

                    <div className="mt-4 inline-block text-left">
                        <div className="text-xs text-gray-400 dark:text-gray-500 mb-1">Обратная матрица A⁻¹:</div>
                        <div className="space-y-1">
                            {rightBlock(board).map((row, i) => (
                                <div key={i} className="flex gap-1.5">
                                    {row.map((cell, j) => (
                                        <div key={j} className="flex items-center justify-center h-9 min-w-[3rem] px-2 text-sm font-mono rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100">
                                            {frFormat(cell)}
                                        </div>
                                    ))}
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {!beatPar && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                А можно короче? ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий уровень →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К уровням
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default GaussJordanGame;
