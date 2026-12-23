// src/components/games/InfiniteDescentGame.tsx
//
// UI «Бесконечного спуска» (роадмап series/infinite-descent, без кубика).
// Игрок спускается по этажам, добыча накапливается частичными суммами ряда,
// а верёвка держит известный вес. Никакой случайности: обрыв — это строгое
// S_n > L, и он предсказуем тем, кто умеет оценить хвост ряда.
//
// Крючок — то самое «ещё один этаж?»: решение принимается ДО того, как виден
// следующий член. Поэтому будущие этажи закрыты, а семейства рядов и способ
// оценить хвост висят на экране всегда — набор случаев конечен, и прятать его
// значило бы проверять память, а не понимание.
//
// Вся математика — в чистом src/games/infiniteDescent; сеть — на странице.
import { useMemo, useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import {
    MAX_FLOORS, formatAmount, termLabel, type Descent,
} from '../../games/infiniteDescent/series';
import {
    canDescend, createRun, descend, evacuate, loadOf, starsForRun,
    type DescentRun,
} from '../../games/infiniteDescent/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';

interface InfiniteDescentGameProps {
    level: Descent;
    bestMetric?: number | null; // рекорд: промах мимо безопасной глубины
    bestStars?: number;
    hasNextLevel?: boolean;
    onMove?: (floor: number) => void;
    onComplete?: (result: {
        stars: 0 | 1 | 2 | 3; floor: number; miss: number; snapped: boolean; timeMs: number;
    }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Вводный экран — один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

/** Шпаргалка: как оценить, сколько ряд ещё может добавить. */
const FAMILIES: Array<{ icon: string; name: string; tail: string }> = [
    {
        icon: '📉', name: 'Геометрический: 1, q, q², …',
        tail: 'остаток не больше следующего члена, делённого на (1 − q). Считается точно.',
    },
    {
        icon: '🪤', name: 'Гармонический: 1, 1/2, 1/3, …',
        tail: 'остаток не ограничен ничем. Члены → 0, а сумма растёт без предела — рано или поздно порвёт.',
    },
    {
        icon: '🔁', name: 'Знакочередующийся: 1, −1/2, 1/3, …',
        tail: 'остаток не больше первого отброшенного члена; суммы колеблются, и самая тяжёлая — в самом начале.',
    },
    {
        icon: '🎯', name: 'Степенной: 1, 1/2ᵖ, 1/3ᵖ (p > 1)',
        tail: 'сходится — но сравните ПРЕДЕЛ с верёвкой: он вполне может оказаться выше.',
    },
];

const InfiniteDescentGame = ({
    level, bestMetric, bestStars, hasNextLevel, onMove, onComplete, onExit, onNextLevel,
}: InfiniteDescentGameProps) => {
    const [run, setRun] = useState<DescentRun>(createRun);
    const [result, setResult] = useState<{ stars: 0 | 1 | 2 | 3; floor: number; snapped: boolean } | null>(null);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const startedAt = useRef<number>(Date.now());

    const load = loadOf(level, run);
    const overLimit = load > level.limit;
    // Шкала с запасом, чтобы обрыв было видно, а не упирался в конец дорожки.
    const scale = useMemo(
        () => Math.max(level.limit * 1.3, load * 1.05, 1),
        [level.limit, load],
    );
    const pct = (v: number) => `${Math.max(0, Math.min(100, (v / scale) * 100))}%`;

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startedAt.current = Date.now();
    };

    const finish = (next: DescentRun) => {
        const stars = starsForRun(level, next);
        const snapped = next.status === 'snapped';
        setResult({ stars, floor: next.floor, snapped });
        onComplete?.({
            stars,
            floor: next.floor,
            miss: Math.abs(next.floor - level.safeDepth),
            snapped,
            timeMs: Date.now() - startedAt.current,
        });
    };

    const goDown = () => {
        if (!canDescend(run)) return;
        const next = descend(level, run);
        setRun(next);
        onMove?.(next.floor);
        if (next.status === 'snapped') finish(next);
    };

    const goUp = () => {
        if (run.status !== 'descending') return;
        const next = evacuate(run);
        setRun(next);
        finish(next);
    };

    const restart = () => {
        setRun(createRun());
        setResult(null);
        startedAt.current = Date.now();
    };

    const revealed = run.floor;
    const rows = Array.from({ length: MAX_FLOORS }, (_, i) => i + 1);
    // Открытые этажи, а в разборе — ещё и самый глубокий безопасный.
    const shownFloors = Math.min(MAX_FLOORS, result ? Math.max(revealed, level.safeDepth) : revealed);

    return (
        <div className="max-w-2xl mx-auto">
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Как спускаться</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">🪢 Идея:</span> на каждом этаже добавляется очередной член ряда. Верёвка держит известный вес — если накопленная сумма его перейдёт, она рвётся, и добыча остаётся внизу.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🎯 Цель:</span> уйти с самого глубокого этажа, на котором верёвка ещё цела.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🧮 Здесь нет удачи.</span> Обрыв не бросок кубика, а строгое неравенство: он полностью предсказуем, если оценить, сколько ряд ещё может добавить.</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Следующий этаж закрыт до того, как вы на него шагнёте. Шпаргалка по семействам рядов висит на экране всегда.</p>
                    </div>
                    {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                    <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                        <FirstMoveSteps gameId="infinite_descent" />
                    </div>

                    <TeachesNote gameId="infinite_descent" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            Понятно, вниз
                        </button>
                    </RulesFooter>
                </RulesModal>
            )}

            <div className="flex items-center justify-between mb-3">
                <button
                    type="button"
                    onClick={() => onExit?.(!!result)}
                    className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                >
                    ← К спускам
                </button>
                <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <span>Тир {level.tier}</span>
                    {typeof bestMetric === 'number' && (bestStars ?? 0) > 0 && (
                        <span className="text-gray-400 dark:text-gray-500">
                            · рекорд {bestMetric === 0 ? 'точно в цель' : `мимо на ${bestMetric}`}
                        </span>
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

            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">{level.title}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">{level.story}</p>

            {/* Верёвка и текущий вес */}
            <div className="p-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <div className="flex items-center justify-between text-sm mb-2">
                    <span className="text-gray-600 dark:text-gray-300">
                        🪢 Верёвка выдержит <span className="font-mono font-bold text-gray-900 dark:text-white">{formatAmount(level.limit)}</span>
                    </span>
                    <span className={`font-mono font-bold ${overLimit ? 'text-cardinal' : 'text-gray-900 dark:text-white'}`}>
                        сейчас {formatAmount(load)}
                    </span>
                </div>
                <div className="relative h-5 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                    <div
                        className={`absolute inset-y-0 left-0 transition-all duration-200 ${overLimit ? 'bg-cardinal' : 'bg-feather'}`}
                        style={{ width: pct(load) }}
                    />
                    {/* Отметка предела — поверх заливки, иначе при обрыве её не видно */}
                    <div
                        className="absolute inset-y-0 border-l-2 border-dashed border-gray-700 dark:border-gray-200"
                        style={{ left: pct(level.limit) }}
                        aria-hidden="true"
                    />
                </div>
                <div className="mt-1 text-xs text-gray-400 dark:text-gray-500 text-right">
                    пунктир — предел прочности
                </div>
            </div>

            {/* Действия */}
            {!result && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                        type="button"
                        onClick={goDown}
                        disabled={!canDescend(run)}
                        className="btn-3d h-12 text-sm bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light hover:border-brand disabled:opacity-40 focus-visible:ring-brand-light"
                    >
                        ⬇ Спуститься ниже
                    </button>
                    <button
                        type="button"
                        onClick={goUp}
                        className="btn-3d h-12 text-sm bg-feather hover:brightness-105 border-feather-shade text-white focus-visible:ring-feather-light"
                    >
                        ⬆ Эвакуироваться
                    </button>
                </div>
            )}

            {/* Разбор */}
            {result && (
                <div className={`mt-3 p-6 rounded-3xl border-2 text-center animate-pop-in ${
                    result.stars > 0 ? 'border-feather/40 bg-feather/5' : 'border-macaw/40 bg-macaw/5'
                }`}>
                    <div className={`text-3xl mb-2 ${result.stars > 0 ? 'text-bee' : 'text-gray-300 dark:text-gray-600'}`}>
                        {'★'.repeat(result.stars)}{'☆'.repeat(3 - result.stars)}
                    </div>
                    <div className="font-extrabold text-gray-900 dark:text-white">
                        {result.snapped
                            ? `Верёвка лопнула на ${result.floor}-м этаже: ${formatAmount(level.sums[result.floor - 1])} против ${formatAmount(level.limit)}`
                            : result.floor === 0
                                ? 'Вы так и не спустились'
                                : `Ушли с ${result.floor}-го этажа, добыча ${formatAmount(level.sums[result.floor - 1])}`}
                    </div>

                    <div className="text-sm mt-1">
                        {result.stars === 3
                            ? <span className="text-feather-shade dark:text-feather font-bold">🎯 Глубже было нельзя — это и есть предел.</span>
                            : result.snapped
                                ? <span className="text-macaw-shade dark:text-macaw">Не беда: посмотрите, где проходила граница.</span>
                                : <span className="text-gray-500 dark:text-gray-400">Можно было спуститься глубже.</span>}
                    </div>

                    <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
                        Самый глубокий безопасный этаж — <b>{level.safeDepth}</b>, там сумма{' '}
                        {formatAmount(level.sums[level.safeDepth - 1])}.{' '}
                        {level.breaks
                            ? `Следующий добавил бы ${termLabel(level.series, level.safeDepth + 1)} и перевёл сумму за предел.`
                            : 'Этот ряд не перейдёт предел никогда — можно было идти до самого дна.'}
                    </p>

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {result.stars < 3 && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                Ещё спуск ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий спуск →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К спускам
                        </button>
                    </div>
                </div>
            )}

            {/* Шахта */}
            <div className="mt-3 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                {rows.slice(0, shownFloors).map((floor) => {
                    const seen = floor <= revealed;
                    const snappedHere = result?.snapped && floor === result.floor;
                    const optimum = result && floor === level.safeDepth;
                    return (
                        <div
                            key={floor}
                            className={`flex items-center gap-3 px-4 py-2 text-sm border-b last:border-b-0 border-gray-100 dark:border-gray-800 ${
                                snappedHere ? 'bg-cardinal/10'
                                    : optimum ? 'bg-bee/15'
                                        : seen ? 'bg-white dark:bg-gray-800/40' : 'bg-gray-50 dark:bg-gray-900/30'
                            }`}
                        >
                            <span className="w-16 shrink-0 text-gray-400 dark:text-gray-500">этаж {floor}</span>
                            {seen ? (
                                <>
                                    <span className="w-20 shrink-0 font-mono text-gray-600 dark:text-gray-300">
                                        {termLabel(level.series, floor)}
                                    </span>
                                    <span className="font-mono text-gray-900 dark:text-white">
                                        S = {formatAmount(level.sums[floor - 1])}
                                    </span>
                                    {snappedHere && <span className="ml-auto text-cardinal font-bold">верёвка лопнула</span>}
                                    {optimum && !snappedHere && <span className="ml-auto text-bee font-bold">глубже нельзя</span>}
                                </>
                            ) : (
                                <span className="text-gray-300 dark:text-gray-600">— закрыто —</span>
                            )}
                        </div>
                    );
                })}
                {/* Закрытые этажи одной строкой: список из них отодвигал поле и действия за экран. */}
                {shownFloors < MAX_FLOORS && (
                    <div className="px-4 py-2 text-sm bg-gray-50 dark:bg-gray-900/30 text-gray-400 dark:text-gray-500">
                        {shownFloors === 0 ? `этажи 1–${MAX_FLOORS}` : `этажи ${shownFloors + 1}–${MAX_FLOORS}`} — закрыты
                    </div>
                )}
            </div>

            {/* Проводка появляется только после интро: пока правила на экране,
                вести за руку не по чему. Стоит под действиями, чтобы не уводить их с экрана. */}
            {!showIntro && <div className="mt-3"><FirstMoveHint gameId="infinite_descent" /></div>}

            {/* Шпаргалка — всегда на виду */}
            <div className="mt-4 p-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <div className="text-xs font-bold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-2">
                    Сколько ряд ещё может добавить
                </div>
                <ul className="space-y-1.5">
                    {FAMILIES.map((f) => (
                        <li key={f.name} className="text-xs text-gray-600 dark:text-gray-300">
                            <span aria-hidden="true">{f.icon}</span>{' '}
                            <span className="font-medium text-gray-900 dark:text-white">{f.name}</span> — {f.tail}
                        </li>
                    ))}
                </ul>
            </div>

        </div>
    );
};

export default InfiniteDescentGame;
