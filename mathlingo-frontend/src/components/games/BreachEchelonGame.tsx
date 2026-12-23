// src/components/games/BreachEchelonGame.tsx
//
// UI игры «Взлом: Эшелон». Игрок тратит ограниченный буфер операций над
// строками, закрывая несколько целей сразу; короткая цель — префикс длинной,
// поэтому главный выбор каждого хода: забрать гарантированное сейчас или
// потратить остаток буфера на большее.
//
// Режим показа — live-preview: матрица пересчитывается сразу после клика.
// Изменившиеся клетки подсвечиваются, чтобы «что именно сделал этот токен»
// читалось без объяснений. Подсветка декоративная — при отключённых
// анимациях игра остаётся полностью проходимой (урок DerivFall: функционал
// не должен зависеть от animation).
//
// Вся математика — в чистом движке src/games/breachEchelon. Компонент не
// ходит в API сам: телеметрию и прогресс дёргает страница через колбэки.
import { useMemo, useRef, useState } from 'react';
import { useRulesDialog } from '../../hooks/useRulesDialog';
import { frFormat } from '../../games/matrix/fraction';
import { formatRowOp, type RowOp } from '../../games/matrix/rowOps';
import type { BreachLevel } from '../../games/breachEchelon/generator';
import { nextEchelonTarget } from '../../games/breachEchelon/coach';
import {
    applyToken, canApply, canScan, cashOut, completedCount, createState,
    movesLeft, scanToken, scansLeft, score, starsForRun,
    type BreachState, type PlayToken,
} from '../../games/breachEchelon/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';

export interface BreachRunResult {
    stars: 0 | 1 | 2 | 3;
    score: number;
    moves: number;
    daemonsCompleted: string[];
    timeMs: number;
}

interface BreachEchelonGameProps {
    level: BreachLevel;
    bestStars?: number;
    hasNextLevel?: boolean;
    onMove?: (op: RowOp) => void;
    onScan?: () => void;
    onComplete?: (result: BreachRunResult) => void;
    onExit?: (finished: boolean) => void;
    onNextLevel?: () => void;
    onRestart?: () => void;
}

// Вводный экран показываем один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

const KIND_LABEL: Record<RowOp['kind'], string> = {
    swap: 'Перестановка',
    scale: 'Умножение',
    combine: 'Сложение',
};

const KIND_ICON: Record<RowOp['kind'], string> = {
    swap: '⇅',
    scale: '×',
    combine: '+',
};

const starRow = (stars: number) =>
    `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

const BreachEchelonGame = ({
    level, bestStars, hasNextLevel, onMove, onScan, onComplete, onExit, onNextLevel, onRestart,
}: BreachEchelonGameProps) => {
    const [state, setState] = useState<BreachState>(() => createState(level));
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const rulesRef = useRulesDialog(showIntro, () => dismissIntro(), { modal: false });
    const startRef = useRef<number>(Date.now());
    const reportedRef = useRef(false);
    const previousCells = useRef(state.cells);
    // Рекорд на момент ВХОДА в уровень. Сохранение результата обновляет
    // bestStars ещё до того, как отрисуется экран итога, поэтому сравнение с
    // живым значением всегда ложно и поздравление не показывается никогда.
    const bestAtStart = useRef(bestStars ?? 0);

    const n = level.layout.size;
    const totalCols = state.cells[0].length;
    // Ближайшая цель — только на вводных уровнях и пока «Ступень» не закрыта.
    const refOpen = level.daemons.some((d) => d.type === 'ref' && state.completed[d.id] === undefined);
    const echelonTarget = level.tier === 1 && refOpen && state.status === 'playing'
        ? nextEchelonTarget(state.cells, n)
        : null;
    const finished = state.status !== 'playing';

    // Клетки, изменившиеся последним ходом — только для подсветки.
    const changed = useMemo(() => {
        const marks = new Set<string>();
        const before = previousCells.current;
        state.cells.forEach((row, i) => row.forEach((cell, j) => {
            if (frFormat(cell) !== frFormat(before[i]?.[j] ?? cell)) marks.add(`${i}:${j}`);
        }));
        return marks;
    }, [state.cells]);

    const report = (next: BreachState) => {
        if (next.status === 'playing' || reportedRef.current) return;
        reportedRef.current = true;
        onComplete?.({
            stars: starsForRun(next),
            score: score(next),
            moves: next.movesUsed,
            daemonsCompleted: Object.keys(next.completed),
            timeMs: Date.now() - startRef.current,
        });
    };

    const handleApply = (token: PlayToken) => {
        if (!canApply(state, token.id)) return;
        previousCells.current = state.cells;
        const next = applyToken(state, token.id);
        setState(next);
        onMove?.(token.op);
        report(next);
    };

    const handleScan = (token: PlayToken) => {
        if (!canScan(state, token.id)) return;
        setState(scanToken(state, token.id));
        onScan?.();
    };

    const handleCashOut = () => {
        const next = cashOut(state);
        setState(next);
        report(next);
    };

    const handleRestart = () => {
        previousCells.current = level.initial;
        reportedRef.current = false;
        startRef.current = Date.now();
        bestAtStart.current = bestStars ?? 0; // предыдущий заход мог поднять планку
        setState(createState(level));
        onRestart?.();
    };

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startRef.current = Date.now(); // не штрафуем время за чтение правил
    };

    const stars = starsForRun(state);
    const done = completedCount(state);

    // — Вводный экран —
    if (showIntro) {
        return (
            <div ref={rulesRef} role="region" aria-label="Как играть" tabIndex={-1} data-rules-root className="card-soft p-6 sm:p-8 focus:outline-none">
                <div className="brand-icon-badge mb-4">🔓</div>
                <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white">Взлом: Эшелон</h2>
                <p className="mt-2 text-gray-600 dark:text-gray-300">
                    У вас ограниченный буфер операций над строками матрицы. Каждый токен —
                    одно преобразование, и потратить его можно только один раз.
                </p>

                <ul className="mt-5 space-y-3 text-sm text-gray-700 dark:text-gray-300">
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">🎯</span>
                        <span>
                            <b>Целей несколько сразу.</b> Короткая закрывается по пути к длинной —
                            матрица проверяется после каждого хода.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">🔀</span>
                        <span>
                            <b>Порядок важнее набора.</b> Те же токены в другом порядке дают другую
                            матрицу — это и есть метод Гаусса на практике.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">👆</span>
                        <span>
                            <b>Нажатие — это ход.</b> Токен сразу применяется к матрице и тратит
                            ход из буфера: строку отдельно выбирать не нужно, отмены нет.
                        </span>
                    </li>
                    {level.scanLimit > 0 && (
                        <li className="flex gap-3">
                            <span className="text-lg leading-none">◈</span>
                            <span>
                                <b>Скрытые токены.</b> Виден тип операции, но не параметр. Скан вскрывает
                                его и <b>не тратит ход</b> — но сканов мало.
                            </span>
                        </li>
                    )}
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">💾</span>
                        <span>
                            <b>Можно уйти с добычей.</b> Забрать закрытые цели, не доигрывая буфер, —
                            нормальное решение, а не сдача.
                        </span>
                    </li>
                </ul>

                {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                <div className="mt-4">
                    <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                    <FirstMoveSteps gameId="breach_echelon" />
                </div>

                <TeachesNote gameId="breach_echelon" />

                <IntroActions>
                    <button
                        type="button"
                        onClick={dismissIntro}
                        className="btn-3d w-full bg-feather hover:brightness-105 border-feather-shade text-white focus-visible:ring-feather-light"
                    >
                        Понятно, начинаем
                    </button>
                </IntroActions>
            </div>
        );
    }

    return (
        <div className="space-y-5">
            {/* — Шапка: уровень и ресурсы — */}
            <div className="card-soft p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                            Тир {level.tier} · пар {level.par}
                        </div>
                        <h2 className="text-xl font-extrabold text-gray-900 dark:text-white">{level.title}</h2>
                    </div>
                    {/* «?» возвращает правила: интро здесь — отдельный экран, без кнопки его не перечитать. */}
                    <div className="ml-auto flex items-center gap-2">
                        {bestAtStart.current > 0 && (
                            <div className="text-sm font-bold text-bee" title="Ваш лучший результат">
                                рекорд {starRow(bestAtStart.current)}
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={() => setShowIntro(true)}
                            aria-label="Как играть"
                            title="Как играть"
                            className="h-11 w-11 sm:h-8 sm:w-8 rounded-full border border-gray-200 dark:border-gray-700 text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand hover:border-brand transition-colors"
                        >
                            ?
                        </button>
                    </div>
                </div>

                <div className="mt-2 sm:mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                    <div>
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">БУФЕР</div>
                        <div className="mt-1 flex items-center gap-1.5">
                            {Array.from({ length: level.bufferLimit }, (_, i) => (
                                <span
                                    key={i}
                                    className={`w-3.5 h-3.5 rounded-md border-2 transition-colors ${
                                        i < state.movesUsed
                                            ? 'bg-gray-200 dark:bg-gray-700 border-gray-300 dark:border-gray-600'
                                            : 'bg-brand border-brand-deep'
                                    }`}
                                />
                            ))}
                            <span className="ml-1.5 text-sm font-bold text-gray-700 dark:text-gray-200">
                                {movesLeft(state)} из {level.bufferLimit}
                            </span>
                        </div>
                    </div>

                    {level.scanLimit > 0 && (
                        <div>
                            <div className="text-xs font-bold text-gray-500 dark:text-gray-400">СКАНЫ</div>
                            <div className="mt-1 text-sm font-bold text-macaw">
                                {'◈'.repeat(scansLeft(state))}
                                <span className="text-gray-300 dark:text-gray-600">
                                    {'◈'.repeat(state.scansUsed)}
                                </span>
                                <span className="ml-1.5 text-gray-700 dark:text-gray-200">
                                    {scansLeft(state)} из {level.scanLimit}
                                </span>
                            </div>
                        </div>
                    )}

                    <div className="ml-auto text-right">
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">ОЧКИ</div>
                        <div className="mt-1 text-lg font-extrabold text-feather-shade dark:text-feather">
                            {score(state)}
                        </div>
                    </div>
                </div>
            </div>

            <div className="grid gap-3 sm:gap-5 lg:grid-cols-[1fr_20rem] lg:items-start">
                {/* — Живая матрица — */}
                <div className="card-soft p-4 sm:p-5 lg:col-start-1">
                    <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Рабочая матрица
                    </div>
                    <div className="mt-3 overflow-x-auto">
                        <table className="font-mono text-sm sm:text-base">
                            <tbody>
                                {state.cells.map((row, i) => (
                                    <tr key={i} className="align-middle">
                                        <td className="pr-3 text-xs font-bold text-gray-400 dark:text-gray-500 align-middle">
                                            R{i + 1}
                                        </td>
                                        {row.map((cell, j) => (
                                            <td
                                                key={j}
                                                className={`px-1 py-0.5 ${
                                                    j === n && totalCols > n
                                                        ? 'border-l-2 border-dashed border-gray-300 dark:border-gray-600 pl-3'
                                                        : ''
                                                }`}
                                            >
                                                <span
                                                    data-target-cell={echelonTarget?.row === i && echelonTarget.col === j ? 'true' : undefined}
                                                    className={`inline-flex min-w-[3rem] justify-center rounded-xl border-2 px-2 py-1.5 tabular-nums transition-colors ${
                                                        echelonTarget?.row === i && echelonTarget.col === j
                                                            ? 'border-bee bg-bee/20 font-bold text-gray-900 dark:text-white ring-2 ring-bee'
                                                            : changed.has(`${i}:${j}`)
                                                            ? 'animate-pop-in border-brand bg-brand/10 text-brand font-bold'
                                                            : frFormat(cell) === '0'
                                                                ? 'border-transparent text-gray-300 dark:text-gray-600'
                                                                : 'border-transparent text-gray-900 dark:text-gray-100 font-bold'
                                                    }`}
                                                >
                                                    {frFormat(cell)}
                                                </span>
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {echelonTarget && (
                        <p data-testid="breach-target" className="mt-2 text-sm font-bold text-gray-800 dark:text-gray-100">
                            🎯 Ближайшая цель: на месте выделенного {frFormat(state.cells[echelonTarget.row][echelonTarget.col])}{' '}
                            (R{echelonTarget.row + 1}, столбец {echelonTarget.col + 1}) должен стоять 0 — тогда под ведущим
                            элементом останутся только нули.
                        </p>
                    )}
                    {totalCols > n && (
                        <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
                            {level.layout.augment === 'identity'
                                ? 'Справа — единичная матрица: она превратится в A⁻¹.'
                                : 'Справа — столбец свободных членов b.'}
                        </p>
                    )}
                </div>

                {/* — Токены — */}
                <div className="card-soft p-4 sm:p-5 lg:col-start-1">
                    <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Токены операций
                    </div>
                    <p data-testid="breach-token-note" className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                        Нажатие на токен сразу применяет его к матрице и тратит ход из буфера — отмены нет.
                    </p>
                    {level.scanLimit > 0 && (
                        <p data-testid="breach-scan-note" className="mt-1 text-xs text-macaw-shade dark:text-macaw">
                            ◈ на скрытом токене — скан: вскрывает параметр и не тратит ход. Сканов {level.scanLimit}.
                        </p>
                    )}
                    <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                        {state.tokens.map((token) => {
                            const usable = canApply(state, token.id);
                            const scannable = canScan(state, token.id);
                            const blind = !token.scanned && !token.used;
                            return (
                                <div key={token.id} className="relative">
                                    <button
                                        type="button"
                                        disabled={!usable}
                                        onClick={() => handleApply(token)}
                                        className={`w-full rounded-2xl border-2 px-3 py-2.5 text-left font-mono text-sm transition-all ${
                                            token.used
                                                ? 'border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 text-gray-400 dark:text-gray-600 line-through'
                                                : blind
                                                    ? 'border-macaw bg-macaw/10 text-macaw-shade dark:text-macaw hover:bg-macaw/20'
                                                    : 'border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 hover:border-brand hover:bg-brand/5'
                                        } ${!usable && !token.used ? 'opacity-50' : ''}`}
                                    >
                                        {blind ? (
                                            <span className="flex items-center gap-2">
                                                <span className="text-base">{KIND_ICON[token.op.kind]}</span>
                                                <span className="font-sans font-bold">{KIND_LABEL[token.op.kind]}</span>
                                                <span className="font-sans text-xs opacity-70">параметр скрыт</span>
                                            </span>
                                        ) : (
                                            formatRowOp(token.op)
                                        )}
                                    </button>
                                    {scannable && (
                                        <button
                                            type="button"
                                            onClick={() => handleScan(token)}
                                            title="Вскрыть параметр — не тратит ход"
                                            className="absolute -top-2 -right-2 w-7 h-7 rounded-full border-2 border-macaw-shade bg-macaw text-white text-xs font-bold shadow-sm hover:brightness-105 transition-all"
                                        >
                                            ◈
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {!finished && (
                        <div className="mt-5 flex flex-wrap gap-3">
                            {/* Пока забирать нечего, кнопка нейтрально-серая: жёлтый
                                фон с полупрозрачностью делал белый текст нечитаемым. */}
                            <button
                                type="button"
                                onClick={handleCashOut}
                                disabled={done === 0}
                                className={`btn-3d min-h-11 px-4 text-sm ${
                                    done === 0
                                        ? 'bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-400 dark:text-gray-500 cursor-not-allowed'
                                        : 'bg-bee hover:brightness-105 border-bee-shade text-white focus-visible:ring-bee'
                                }`}
                            >
                                {done === 0 ? 'Пока нечего забирать' : `Забрать ${score(state)} очков и выйти`}
                            </button>
                            <button
                                type="button"
                                onClick={handleRestart}
                                className="btn-3d min-h-11 px-4 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm focus-visible:ring-gray-400"
                            >
                                Начать заново
                            </button>
                        </div>
                    )}
                </div>

                {/* — Цели — */}
                <div className="card-soft p-4 sm:p-5 lg:col-start-2 lg:row-start-1 lg:row-span-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Цели · {done} из {level.daemons.length}
                    </div>
                    <ul className="mt-3 space-y-2.5">
                        {level.daemons.map((daemon) => {
                            const step = state.completed[daemon.id];
                            const isDone = step !== undefined;
                            const justNow = state.justCompleted.includes(daemon.id);
                            return (
                                <li
                                    key={daemon.id}
                                    className={`rounded-2xl border-2 p-3 transition-colors ${
                                        isDone
                                            ? 'border-feather bg-feather/10'
                                            : 'border-gray-200 dark:border-gray-700'
                                    } ${justNow ? 'animate-pop-in' : ''}`}
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={`font-bold ${isDone ? 'text-feather-shade dark:text-feather' : 'text-gray-900 dark:text-white'}`}>
                                            {isDone ? '✔' : '○'} {daemon.title}
                                        </span>
                                        <span className="text-xs font-bold text-bee shrink-0">+{daemon.reward}</span>
                                    </div>
                                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                        {isDone ? `Закрыта на ${step}-м ходу` : daemon.hint}
                                    </p>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            </div>

            <FirstMoveHint gameId="breach_echelon" />

            {/* — Итог захода — */}
            {finished && (
                <div className="card-soft p-6">
                    <div className="text-3xl text-bee">{starRow(stars)}</div>
                    <h3 className="mt-2 text-xl font-extrabold text-gray-900 dark:text-white">
                        {state.status === 'won'
                            ? 'Все цели закрыты!'
                            : done > 0
                                ? 'Заход засчитан'
                                : 'Буфер кончился'}
                    </h3>
                    <p className="mt-1 text-gray-600 dark:text-gray-300">
                        {state.status === 'won'
                            ? `${state.movesUsed} ${state.movesUsed === 1 ? 'ход' : 'ходов'} из ${level.bufferLimit}, ${score(state)} очков.`
                            : done > 0
                                ? `Закрыто целей: ${done} из ${level.daemons.length}. Осталось попробовать другой порядок операций.`
                                : 'Ни одна цель не закрылась — попробуйте начать с операции, которая обнуляет элемент под ведущим.'}
                    </p>

                    {stars > bestAtStart.current && stars > 0 && (
                        <p className="mt-2 font-bold text-feather-shade dark:text-feather">Новый личный рекорд!</p>
                    )}

                    <div className="mt-5 flex flex-wrap gap-3">
                        {state.status === 'won' && hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий уровень
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={handleRestart}
                            className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm focus-visible:ring-brand-light"
                        >
                            Ещё раз
                        </button>
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm focus-visible:ring-gray-400"
                        >
                            К уровням
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default BreachEchelonGame;
