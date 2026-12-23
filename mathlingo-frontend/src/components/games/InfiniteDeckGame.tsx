// src/components/games/InfiniteDeckGame.tsx
//
// UI «Бесконечной колоды» (роадмап series/infinite-deck). Карты — члены ряда
// c_k·xᵏ; сумма обязана оставаться в КОРИДОРЕ на каждом шаге, а не только в
// конце. Именно это возвращает смысл порядку розыгрыша, на отсутствие которого
// жаловался сам роадмап (раздел 6 Q2): жадное «сначала все минусы» ломается о
// нижнюю границу.
//
// Ход, выводящий из коридора, не проигрывает забег, а просто не проходит — и
// карта показывается недоступной с подписью, куда бы уехала сумма. Отмена хода
// есть всегда: это головоломка, её нужно щупать.
//
// Вся математика — в чистом src/games/infiniteDeck; сеть — на странице.
import { useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import { formatSum, formatValue, type DeckLevel } from '../../games/infiniteDeck/deck';
import {
    canPlay, chooseX, createRun, finish, hasLegalMove, inTarget, isPlayed, planOf,
    play, starsForRun, sumAfter, sumOf, undo,
    type DeckRun,
} from '../../games/infiniteDeck/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';

interface InfiniteDeckGameProps {
    level: DeckLevel;
    bestMetric?: number | null; // рекорд: сколько карт ушло
    bestStars?: number;
    hasNextLevel?: boolean;
    onMove?: () => void;
    onComplete?: (result: {
        stars: 0 | 1 | 2 | 3; cards: number; x: number; hit: boolean; timeMs: number;
    }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Вводный экран — один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

/** Печать x: 1/3 и 2/3 читаются дробью лучше, чем 0,333. */
const formatX = (x: number): string => {
    const nice: Array<[number, string]> = [
        [1 / 3, '1/3'], [0.5, '1/2'], [2 / 3, '2/3'], [0.75, '3/4'], [0.25, '1/4'],
    ];
    const found = nice.find(([v]) => Math.abs(v - x) < 1e-9);
    if (found) return found[1];
    return String(Math.round(x * 1000) / 1000).replace('.', ',');
};

const InfiniteDeckGame = ({
    level, bestMetric, bestStars, hasNextLevel, onMove, onComplete, onExit, onNextLevel,
}: InfiniteDeckGameProps) => {
    const [run, setRun] = useState<DeckRun>(() => createRun(level));
    const [result, setResult] = useState<{ stars: 0 | 1 | 2 | 3; cards: number; hit: boolean } | null>(null);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const startedAt = useRef<number>(Date.now());

    const plan = planOf(level, run);
    const sum = sumOf(level, run);
    const hit = inTarget(level, run);
    const stuck = !result && !hasLegalMove(level, run);

    // Шкала коридора: позиция значения в процентах от левой границы.
    const span = level.corridorHi - level.corridorLo;
    const at = (v: number) => `${((v - level.corridorLo) / span) * 100}%`;

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startedAt.current = Date.now();
    };

    const playCard = (index: number) => {
        if (!canPlay(level, run, index)) return;
        setRun(play(level, run, index));
        onMove?.();
    };

    const finishRun = () => {
        if (run.status !== 'playing') return;
        const next = finish(run);
        const stars = starsForRun(level, next);
        setRun(next);
        setResult({ stars, cards: next.played.length, hit: inTarget(level, next) });
        onComplete?.({
            stars,
            cards: next.played.length,
            x: next.x,
            hit: inTarget(level, next),
            timeMs: Date.now() - startedAt.current,
        });
    };

    const restart = () => {
        setRun(createRun(level));
        setResult(null);
        startedAt.current = Date.now();
    };

    const par = plan.par ?? level.par;

    return (
        <div className="max-w-2xl mx-auto">
            {/* Проводка появляется только после интро: пока правила на экране,
                вести за руку не по чему. */}
            {!showIntro && <FirstMoveHint gameId="infinite_deck" />}
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Как играть</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">🃏 Идея:</span> карты — это члены ряда. Разыгрывая их, вы набираете частичную сумму и должны привести её в цель.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🚧 Коридор:</span> сумма обязана оставаться в коридоре <b>на каждом шаге</b>, а не только в конце. Поэтому порядок розыгрыша решает: те же карты в другом порядке могут не пройти.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🏁 Гольф:</span> чем меньше карт потрачено, тем больше звёзд.</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Недоступные ходы просто не проходят — забег этим не портится. Отменить последний ход можно всегда.</p>
                    </div>
                    {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                    <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                        <FirstMoveSteps gameId="infinite_deck" />
                    </div>

                    <TeachesNote gameId="infinite_deck" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            Понятно, играем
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
                    ← К раскладам
                </button>
                <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <span>Тир {level.tier}</span>
                    {typeof bestMetric === 'number' && (bestStars ?? 0) > 0 && (
                        <span className="text-gray-400 dark:text-gray-500">· рекорд {bestMetric} карт</span>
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

            {/* Выбор x — только до первого хода */}
            {level.xOptions.length > 1 && (
                <div className="mb-3 p-3 rounded-2xl border-2 border-brand/30 bg-brand/5">
                    <div className="text-sm text-gray-600 dark:text-gray-300 mb-2">
                        Параметр x — от него зависят номиналы карт
                        {run.played.length > 0 && <span className="text-gray-400 dark:text-gray-500"> (менять поздно)</span>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {level.xOptions.map((x) => (
                            <button
                                key={x}
                                type="button"
                                aria-label={`x = ${formatX(x)}`}
                                aria-pressed={run.x === x}
                                disabled={run.played.length > 0 || run.status !== 'playing'}
                                onClick={() => setRun(chooseX(level, run, x))}
                                className={`btn-3d h-10 px-4 text-sm disabled:opacity-40 ${
                                    run.x === x
                                        ? 'bg-brand text-white border-brand-deep focus-visible:ring-brand-light'
                                        : 'bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light'
                                }`}
                            >
                                x = {formatX(x)}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {/* Коридор и текущая сумма */}
            <div className="p-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <div className="flex items-center justify-between text-sm mb-2">
                    <span className="text-gray-600 dark:text-gray-300">
                        Коридор {formatSum(level.corridorLo)} … {formatSum(level.corridorHi)}
                    </span>
                    <span className={`font-mono font-bold ${hit ? 'text-feather-shade dark:text-feather' : 'text-gray-900 dark:text-white'}`}>
                        сумма {formatSum(sum)}
                    </span>
                </div>
                <div className="relative h-6 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                    {/* Цель */}
                    <div
                        className="absolute inset-y-0 bg-feather/30 border-x-2 border-feather-shade"
                        style={{ left: at(level.targetLo), width: `calc(${at(level.targetHi)} - ${at(level.targetLo)})` }}
                    />
                    {/* Ноль */}
                    <div className="absolute inset-y-0 border-l border-gray-300 dark:border-gray-600" style={{ left: at(0) }} />
                    {/* Текущая сумма */}
                    <div
                        className="absolute -top-1 -bottom-1 w-1 rounded bg-brand transition-all duration-200"
                        style={{ left: at(sum) }}
                        aria-hidden="true"
                    />
                </div>
                <div className="mt-1 text-xs text-gray-400 dark:text-gray-500 text-right">
                    зелёным — цель {formatSum(level.targetLo)}…{formatSum(level.targetHi)}
                </div>
            </div>

            {/* Рука */}
            <div className="mt-3 flex flex-wrap gap-2">
                {plan.values.map((v, i) => {
                    const used = isPlayed(run, i);
                    // После завершения забега несыгранные карты не «заблокированы»
                    // коридором — играть уже просто некуда. Красный на них
                    // выглядел бы как обвинение в ошибке, которой не было.
                    const over = run.status !== 'playing';
                    const allowed = canPlay(level, run, i);
                    const wouldBe = sumAfter(level, run, i);
                    return (
                        <button
                            key={i}
                            type="button"
                            disabled={!allowed}
                            onClick={() => playCard(i)}
                            aria-label={`Карта ${formatValue(v)}${used ? ', уже сыграна' : over ? ', не сыграна' : allowed ? '' : ', выводит за коридор'}`}
                            className={`w-24 h-24 rounded-2xl border-2 flex flex-col items-center justify-center transition-colors ${
                                used
                                    ? 'border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800/40 text-gray-300 dark:text-gray-600'
                                    : allowed
                                        ? 'border-brand/40 bg-white dark:bg-gray-800 text-gray-900 dark:text-white hover:border-brand'
                                        : over
                                            ? 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-400 dark:text-gray-500'
                                            : 'border-cardinal/30 bg-cardinal/5 text-gray-400 dark:text-gray-500'
                            }`}
                        >
                            <span className="font-mono text-lg font-bold">{formatValue(v)}</span>
                            <span className="mt-1 text-[10px] text-gray-400 dark:text-gray-500">
                                {used ? 'сыграна' : over ? 'осталась' : allowed ? `→ ${formatSum(wouldBe)}` : 'за коридор'}
                            </span>
                        </button>
                    );
                })}
            </div>

            {/* Порядок розыгрыша */}
            {run.played.length > 0 && (
                <div className="mt-3 text-sm text-gray-600 dark:text-gray-300">
                    <span className="text-gray-400 dark:text-gray-500">порядок: </span>
                    {run.played.map((i, k) => (
                        <span key={`${i}-${k}`} className="font-mono">
                            {k > 0 && ' → '}{formatValue(plan.values[i])}
                        </span>
                    ))}
                </div>
            )}

            {stuck && (
                <div className="mt-3 text-sm text-center text-fox">
                    Ходов больше нет: любая оставшаяся карта выводит за коридор. Отмените ход или начните заново.
                </div>
            )}

            {/* Действия */}
            {!result && (
                <div className="mt-3 grid grid-cols-3 gap-2">
                    <button
                        type="button"
                        onClick={() => setRun(undo(run))}
                        disabled={run.played.length === 0}
                        className="btn-3d h-11 text-sm bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 disabled:opacity-40 focus-visible:ring-gray-300"
                    >
                        ↩ Отменить
                    </button>
                    <button
                        type="button"
                        onClick={restart}
                        className="btn-3d h-11 text-sm bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 focus-visible:ring-gray-300"
                    >
                        ↺ Заново
                    </button>
                    <button
                        type="button"
                        onClick={finishRun}
                        className={`btn-3d h-11 text-sm text-white ${
                            hit ? 'bg-feather hover:brightness-105 border-feather-shade focus-visible:ring-feather-light'
                                : 'bg-brand hover:bg-brand-dark border-brand-deep focus-visible:ring-brand-light'
                        }`}
                    >
                        ✓ Готово
                    </button>
                </div>
            )}

            {/* Разбор */}
            {result && (
                <div className={`mt-6 p-6 rounded-3xl border-2 text-center animate-pop-in ${
                    result.stars > 0 ? 'border-feather/40 bg-feather/5' : 'border-macaw/40 bg-macaw/5'
                }`}>
                    <div className={`text-3xl mb-2 ${result.stars > 0 ? 'text-bee' : 'text-gray-300 dark:text-gray-600'}`}>
                        {'★'.repeat(result.stars)}{'☆'.repeat(3 - result.stars)}
                    </div>
                    <div className="font-extrabold text-gray-900 dark:text-white">
                        {result.hit
                            ? `Сумма ${formatSum(sum)} — в цели, ${result.cards} карт`
                            : `Сумма ${formatSum(sum)} — мимо цели ${formatSum(level.targetLo)}…${formatSum(level.targetHi)}`}
                    </div>

                    <div className="text-sm mt-1">
                        {result.stars === 3
                            ? <span className="text-feather-shade dark:text-feather font-bold">🎯 Меньшим числом карт цель не взять.</span>
                            : result.hit
                                ? <span className="text-gray-500 dark:text-gray-400">Минимум при x = {formatX(run.x)} — {par} карт.</span>
                                : <span className="text-macaw-shade dark:text-macaw">Ничего страшного — попробуйте другой порядок или другой x.</span>}
                    </div>

                    {!plan.solvable && (
                        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
                            При x = {formatX(run.x)} цель недостижима вовсе: ни один набор карт не даёт сумму
                            в цели, не выходя из коридора. Решаемые варианты —{' '}
                            {level.plans.filter((p) => p.solvable).map((p) => `x = ${formatX(p.x)}`).join(', ')}.
                        </p>
                    )}

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {result.stars < 3 && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                Ещё расклад ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий расклад →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К раскладам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default InfiniteDeckGame;
