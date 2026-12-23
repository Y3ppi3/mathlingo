// src/components/games/WindThrowGame.tsx
//
// UI «Метания по ветру» (роадмап integrals/wind-throw). Угол и сила как
// «пристрелка» выброшены: игрок выбирает МОМЕНТ броска и силу (она задаёт
// длительность полёта), а снос равен интегралу ветра по окну полёта.
//
// Ветер знакопеременный, и это главное отличие от трёх других игр по
// интегралам: участки гасят друг друга, поэтому «снос ровно ноль» — не «ничего
// не накопить», а «накопить поровну в обе стороны». Площадь под окном
// закрашена по знаку: вправо — одним цветом, влево — другим.
//
// Вся математика — в чистом src/games/windThrow; сеть — на странице.
import { useMemo, useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import { formatDrift, type WindLevel } from '../../games/windThrow/wind';
import {
    createRun, currentDrift2, latestLaunch, missForRun, setLaunch, setStrength,
    starsForRun, throwIt, windowOf,
    type ThrowRun,
} from '../../games/windThrow/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';

interface WindThrowGameProps {
    level: WindLevel;
    bestMetric?: number | null; // рекорд: промах в удвоенных единицах
    bestStars?: number;
    hasNextLevel?: boolean;
    onMove?: () => void;
    onComplete?: (result: {
        stars: 0 | 1 | 2 | 3; miss2: number; drift2: number; launch: number; timeMs: number;
    }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Вводный экран — один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

const W = 640;
const H = 220;
const PAD_L = 40;
const PAD_R = 16;
const PAD_V = 18;

const WindThrowGame = ({
    level, bestMetric, bestStars, hasNextLevel, onMove, onComplete, onExit, onNextLevel,
}: WindThrowGameProps) => {
    const [run, setRun] = useState<ThrowRun>(createRun);
    const [result, setResult] = useState<{ stars: 0 | 1 | 2 | 3; miss2: number; drift2: number } | null>(null);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const startedAt = useRef<number>(Date.now());

    const span = useMemo(() => Math.max(...level.wind.map((w) => Math.abs(w)), 1), [level.wind]);
    const x = (minute: number) => PAD_L + (minute / level.minutes) * (W - PAD_L - PAD_R);
    const zeroY = H / 2;
    const y = (value: number) => zeroY - (value / span) * (H / 2 - PAD_V);

    const { from, to } = windowOf(level, run);
    const drift = currentDrift2(level, run);
    const miss = missForRun(level, run);

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startedAt.current = Date.now();
    };

    const pickStrength = (i: number) => {
        if (run.status !== 'aiming') return;
        setRun(setStrength(level, run, i));
        onMove?.();
    };

    const moveLaunch = (delta: number) => {
        if (run.status !== 'aiming') return;
        setRun(setLaunch(level, run, run.launch + delta));
        onMove?.();
    };

    const fire = () => {
        if (run.status !== 'aiming') return;
        const thrown = throwIt(run);
        const stars = starsForRun(level, thrown);
        setRun(thrown);
        setResult({ stars, miss2: missForRun(level, thrown), drift2: currentDrift2(level, thrown) });
        onComplete?.({
            stars, miss2: missForRun(level, thrown), drift2: currentDrift2(level, thrown),
            launch: thrown.launch, timeMs: Date.now() - startedAt.current,
        });
    };

    const restart = () => {
        setRun(createRun());
        setResult(null);
        startedAt.current = Date.now();
    };

    // Площадь под окном, разбитая по знаку: каждая минута — своя трапеция.
    // Через Array.from, а не циклом: правило react-hooks принимает цикл в теле
    // компонента за возможное повторное выполнение хуков и падает на них.
    const slices = Array.from({ length: to - from }, (_, k) => {
        const i = from + k;
        const a = level.wind[i];
        const b = level.wind[i + 1];
        return {
            points: `${x(i)},${zeroY} ${x(i)},${y(a)} ${x(i + 1)},${y(b)} ${x(i + 1)},${zeroY}`,
            positive: a + b >= 0,
        };
    });

    const best = level.exact[0];

    return (
        <div className="max-w-3xl mx-auto">
            {/* Проводка появляется только после интро: пока правила на экране,
                вести за руку не по чему. */}
            {!showIntro && <FirstMoveHint gameId="wind_throw" />}
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Как бросать</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">🎯 Идея:</span> пока снаряд летит, ветер сносит его вбок. Общий снос — это площадь под кривой ветра за время полёта.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">± Знак:</span> ветер дует в обе стороны. Участки «вправо» и «влево» вычитаются друг из друга — поэтому нулевой снос не значит «безветрие».</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🕹 Управление:</span> сила задаёт длительность полёта, а вы выбираете момент броска. Всё, что нужно — поставить окно в правильное место.</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Снос виден до броска: это не пристрелка, а расчёт.</p>
                    </div>
                    {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                    <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                        <FirstMoveSteps gameId="wind_throw" />
                    </div>

                    <TeachesNote gameId="wind_throw" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            Понятно, бросаем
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
                    ← К прогнозам
                </button>
                <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <span>Тир {level.tier}</span>
                    {typeof bestMetric === 'number' && (bestStars ?? 0) > 0 && (
                        <span className="text-gray-400 dark:text-gray-500">
                            · рекорд {bestMetric === 0 ? 'точно в цель' : `промах ${formatDrift(bestMetric).replace('+', '')}`}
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

            <div className="mb-3 flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700">
                <span className="text-sm text-gray-600 dark:text-gray-300">
                    🎯 Нужен снос ровно {formatDrift(level.target2)}
                </span>
                <span className={`shrink-0 font-mono text-sm font-bold ${
                    miss === 0 ? 'text-feather-shade dark:text-feather' : 'text-gray-900 dark:text-white'
                }`}>
                    сейчас {formatDrift(drift)}
                </span>
            </div>

            {/* Прогноз ветра */}
            <div className="p-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img"
                    aria-label={`Ветер по минутам, полёт с ${from} по ${to} минуту`}>
                    {/* Сетка по минутам */}
                    {level.wind.map((_, i) => (
                        <line key={`g-${i}`} x1={x(i)} y1={PAD_V} x2={x(i)} y2={H - PAD_V}
                            className="stroke-gray-200 dark:stroke-gray-700" strokeWidth={1} opacity={0.5} />
                    ))}

                    {/* Площадь окна, по знаку */}
                    {slices.map((s, i) => (
                        <polygon key={`s-${i}`} points={s.points}
                            className={s.positive ? 'fill-macaw' : 'fill-fox'} opacity={0.45} />
                    ))}

                    {/* Ось нуля */}
                    <line x1={PAD_L} y1={zeroY} x2={W - PAD_R} y2={zeroY}
                        className="stroke-gray-400 dark:stroke-gray-500" strokeWidth={1.5} />

                    {/* Кривая ветра */}
                    <polyline points={level.wind.map((w, i) => `${x(i)},${y(w)}`).join(' ')}
                        className="fill-none stroke-brand" strokeWidth={2.5}
                        strokeLinejoin="round" strokeLinecap="round" />
                    {level.wind.map((w, i) => (
                        <circle key={`n-${i}`} cx={x(i)} cy={y(w)} r={3} className="fill-brand" />
                    ))}

                    {/* Границы полёта */}
                    {[from, to].map((m, k) => (
                        <g key={`edge-${k}`}>
                            <line x1={x(m)} y1={PAD_V - 8} x2={x(m)} y2={H - PAD_V + 8}
                                className="stroke-gray-700 dark:stroke-gray-200" strokeWidth={2.5} />
                            <rect x={x(m) - 11} y={PAD_V - 20} width={22} height={14} rx={4}
                                className="fill-gray-700 dark:fill-gray-200" />
                            <text x={x(m)} y={PAD_V - 9} textAnchor="middle"
                                className="fill-white dark:fill-gray-900" fontSize={10} fontWeight="700">{m}</text>
                        </g>
                    ))}

                    {/* Подписи */}
                    <text x={PAD_L - 8} y={y(span) + 4} textAnchor="end"
                        className="fill-gray-400 dark:fill-gray-500" fontSize={10}>+{span}</text>
                    <text x={PAD_L - 8} y={zeroY + 4} textAnchor="end"
                        className="fill-gray-400 dark:fill-gray-500" fontSize={10}>0</text>
                    <text x={PAD_L - 8} y={y(-span) + 4} textAnchor="end"
                        className="fill-gray-400 dark:fill-gray-500" fontSize={10}>−{span}</text>
                    <text x={W - PAD_R} y={H - 3} textAnchor="end"
                        className="fill-gray-400 dark:fill-gray-500" fontSize={10}>минуты</text>
                </svg>
                <div className="text-xs text-gray-400 dark:text-gray-500 text-right">
                    синим — сносит вправо, оранжевым — влево; они вычитаются
                </div>
            </div>

            {/* Управление */}
            {!result && (
                <>
                    <div className="mt-3 flex flex-wrap gap-2">
                        {level.strengths.map((s, i) => (
                            <button
                                key={s.label}
                                type="button"
                                aria-pressed={run.strength === i}
                                aria-label={`Сила ${s.label}, полёт ${s.duration} мин`}
                                onClick={() => pickStrength(i)}
                                className={`btn-3d h-11 px-4 text-sm ${
                                    run.strength === i
                                        ? 'bg-brand text-white border-brand-deep focus-visible:ring-brand-light'
                                        : 'bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light'
                                }`}
                            >
                                {s.label} · {s.duration} мин
                            </button>
                        ))}
                    </div>

                    <div className="mt-3 p-3 rounded-2xl border-2 border-brand/30 bg-brand/5 flex items-center justify-between">
                        <button
                            type="button"
                            aria-label="Бросить раньше"
                            onClick={() => moveLaunch(-1)}
                            className="btn-3d w-11 h-11 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-lg focus-visible:ring-brand-light"
                        >
                            ◀
                        </button>
                        <div className="text-center">
                            <div className="text-xs text-gray-500 dark:text-gray-400">бросок на минуте</div>
                            <div className="font-mono text-lg font-bold text-gray-900 dark:text-white">{run.launch}</div>
                            <div className="text-xs text-gray-400 dark:text-gray-500">полёт {from} → {to}</div>
                        </div>
                        <button
                            type="button"
                            aria-label="Бросить позже"
                            onClick={() => moveLaunch(1)}
                            disabled={run.launch >= latestLaunch(level, run.strength)}
                            className="btn-3d w-11 h-11 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-lg disabled:opacity-40 focus-visible:ring-brand-light"
                        >
                            ▶
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={fire}
                        className="btn-3d mt-3 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                    >
                        🎯 Бросок
                    </button>
                </>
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
                        {result.miss2 === 0
                            ? `Точно в цель: снос ${formatDrift(result.drift2)}`
                            : `Снос ${formatDrift(result.drift2)} при цели ${formatDrift(level.target2)}`}
                    </div>

                    <div className="text-sm mt-1">
                        {result.stars === 3
                            ? <span className="text-feather-shade dark:text-feather font-bold">🎯 Ветер погашен ровно.</span>
                            : <span className="text-macaw-shade dark:text-macaw">
                                Промах {formatDrift(result.miss2).replace('+', '')} — попробуйте сдвинуть окно.
                            </span>}
                    </div>

                    {result.miss2 !== 0 && (
                        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
                            Верный бросок: <b>{level.strengths[best.strength].label}</b> на {best.launch}-й минуте,
                            полёт {best.launch} → {best.launch + level.strengths[best.strength].duration}.
                            {level.exact.length > 1 && ` Таких вариантов ${level.exact.length}.`}
                        </p>
                    )}

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {result.stars < 3 && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                Ещё бросок ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий прогноз →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К прогнозам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default WindThrowGame;
