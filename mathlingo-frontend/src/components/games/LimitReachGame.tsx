// src/components/games/LimitReachGame.tsx
//
// UI «Дотянется ли» (роадмап series/limit-approach-idle, без idle).
// Игрок выбирает генератор, который возьмёт цель за меньшее число шагов.
// Ожидания нет: выбор делается один раз, прогон запускается сразу и служит
// разбором. Потолок a/(1−r) — единственное, что решает: у щедрого на первом
// шаге он часто ниже цели, и тогда цель не берётся никогда.
//
// С третьего тира потолки не показываются — их считает игрок; формула висит
// на экране всегда, потому что проверяем понимание, а не память.
//
// Вся математика — в чистом src/games/limitReach; сеть — на странице.
import { useEffect, useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import {
    ceilingPhrase, describeCeiling, formatNumber, payoutAt, stepsPhrase, totalAfter,
    type ReachLevel,
} from '../../games/limitReach/generator';
import {
    advance, createRun, launch, pick, skip, starsForRun,
    type ReachRun,
} from '../../games/limitReach/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';

interface LimitReachGameProps {
    level: ReachLevel;
    bestMetric?: number | null; // рекорд: за сколько шагов взята цель
    bestStars?: number;
    hasNextLevel?: boolean;
    onPick?: (label: string) => void;
    onComplete?: (result: {
        stars: 0 | 1 | 2 | 3; label: string; steps: number | null; timeMs: number;
    }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Вводный экран — один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

const PLAYBACK_MS = 130;

const LimitReachGame = ({
    level, bestMetric, bestStars, hasNextLevel, onPick, onComplete, onExit, onNextLevel,
}: LimitReachGameProps) => {
    const [run, setRun] = useState<ReachRun>(createRun);
    const [result, setResult] = useState<{ stars: 0 | 1 | 2 | 3; steps: number | null } | null>(null);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const startedAt = useRef<number>(Date.now());
    const reported = useRef(false);

    // Прогон: шаг за шагом, пока не взята цель либо не кончился показ.
    useEffect(() => {
        if (run.status !== 'running') return;
        const timer = setTimeout(() => setRun((prev) => advance(level, prev)), PLAYBACK_MS);
        return () => clearTimeout(timer);
    }, [run, level]);

    useEffect(() => {
        if (run.status !== 'done' || reported.current || run.picked === null) return;
        reported.current = true;
        const stars = starsForRun(level, run);
        const picked = level.options[run.picked];
        setResult({ stars, steps: picked.steps });
        onComplete?.({
            stars, label: picked.label, steps: picked.steps,
            timeMs: Date.now() - startedAt.current,
        });
    }, [run, level, onComplete]);

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startedAt.current = Date.now();
    };

    const start = () => {
        if (run.picked === null) return;
        onPick?.(level.options[run.picked].label);
        setRun(launch(run));
    };

    const restart = () => {
        reported.current = false;
        setRun(createRun());
        setResult(null);
        startedAt.current = Date.now();
    };

    const picked = run.picked === null ? null : level.options[run.picked];
    const shownTotal = picked ? totalAfter(picked, run.shown) : 0;
    const revealed = run.status !== 'choosing';
    const pct = (v: number) => `${Math.max(0, Math.min(100, (v / level.target) * 100))}%`;

    return (
        <div className="max-w-2xl mx-auto">
            {/* Проводка появляется только после интро: пока правила на экране,
                вести за руку не по чему. */}
            {!showIntro && <FirstMoveHint gameId="limit_reach" />}
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Как выбирать</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">⛰ Идея:</span> каждый генератор выдаёт всё меньше и меньше. Его сумма подбирается к потолку <b>a / (1 − r)</b> — и выше не поднимется никогда.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🎯 Цель:</span> выбрать генератор, который возьмёт нужную сумму за меньшее число шагов.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🪤 Ловушка:</span> самый щедрый на первом шаге часто имеет низкий потолок — и не дотянется вообще никогда, сколько ни жди.</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Ждать не нужно: выбрали — и сразу видно, что из этого вышло.</p>
                    </div>
                    {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                    <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                        <FirstMoveSteps gameId="limit_reach" />
                    </div>

                    <TeachesNote gameId="limit_reach" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            Понятно, выбираем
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
                    ← К заходам
                </button>
                <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <span>Тир {level.tier}</span>
                    {typeof bestMetric === 'number' && (bestStars ?? 0) > 0 && (
                        <span className="text-gray-400 dark:text-gray-500">· рекорд {stepsPhrase(bestMetric)}</span>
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
                    ⛰ Кто возьмёт цель — и за сколько шагов?
                </span>
                <span className="shrink-0 font-mono text-sm font-bold text-gray-900 dark:text-white">
                    цель {formatNumber(level.target)}
                </span>
            </div>

            {/* Генераторы */}
            <div className="grid gap-2 sm:grid-cols-2">
                {level.options.map((gen, i) => {
                    const chosen = run.picked === i;
                    const never = revealed && gen.steps === null;
                    return (
                        <button
                            key={gen.label}
                            type="button"
                            disabled={run.status !== 'choosing'}
                            aria-pressed={chosen}
                            aria-label={`Генератор ${gen.label}, первая выплата ${formatNumber(gen.a)}, множитель ${formatNumber(gen.r)}`}
                            onClick={() => setRun(pick(level, run, i))}
                            className={`p-3 rounded-2xl border-2 text-left transition-colors ${
                                chosen
                                    ? 'border-brand bg-brand/10'
                                    : never
                                        ? 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/40'
                                        : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-brand/50'
                            }`}
                        >
                            <div className="flex items-center justify-between">
                                <span className="font-bold text-gray-900 dark:text-white">{gen.label}</span>
                                <span className="font-mono text-xs text-gray-500 dark:text-gray-400">
                                    a = {formatNumber(gen.a)} · r = {formatNumber(gen.r)}
                                </span>
                            </div>
                            <div className="mt-1 font-mono text-xs text-gray-600 dark:text-gray-300">
                                {[1, 2, 3, 4].map((n) => formatNumber(Math.round(payoutAt(gen, n) * 100) / 100)).join(' · ')} …
                            </div>
                            <div className="mt-1 text-xs">
                                {level.showCeiling || revealed ? (
                                    <span className={never ? 'text-cardinal' : 'text-gray-500 dark:text-gray-400'}>
                                        {ceilingPhrase(gen)}
                                        {revealed && (never ? ' — не дотянется' : ` · ${stepsPhrase(gen.steps!)}`)}
                                    </span>
                                ) : (
                                    <span className="text-gray-400 dark:text-gray-500">потолок — посчитайте сами</span>
                                )}
                            </div>
                        </button>
                    );
                })}
            </div>

            {/* Формула — всегда на виду */}
            <div className="mt-3 p-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 text-xs text-gray-600 dark:text-gray-300">
                <span className="font-medium text-gray-900 dark:text-white">Потолок суммы</span> при r &lt; 1 равен
                <span className="font-mono"> a / (1 − r)</span>. Если он не выше цели, цель не будет взята никогда —
                сколько шагов ни делай. При r ≥ 1 потолка нет вовсе, но и шагов может понадобиться больше.
            </div>

            {/* Прогон */}
            {revealed && picked && (
                <div className="mt-3 p-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                    <div className="flex items-center justify-between text-sm mb-2">
                        <span className="text-gray-600 dark:text-gray-300">
                            Генератор {picked.label} · шаг {run.shown}
                        </span>
                        <span className="font-mono font-bold text-gray-900 dark:text-white">
                            {formatNumber(Math.round(shownTotal * 100) / 100)} / {formatNumber(level.target)}
                        </span>
                    </div>
                    <div className="relative h-4 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                        <div
                            className={`absolute inset-y-0 left-0 ${shownTotal >= level.target ? 'bg-feather' : 'bg-brand'}`}
                            style={{ width: pct(shownTotal) }}
                        />
                        {picked.ceiling !== null && picked.ceiling < level.target && (
                            <div
                                className="absolute inset-y-0 border-l-2 border-dashed border-cardinal"
                                style={{ left: pct(picked.ceiling) }}
                                aria-hidden="true"
                            />
                        )}
                    </div>
                    {picked.ceiling !== null && picked.ceiling < level.target && (
                        <div className="mt-1 text-xs text-cardinal text-right">
                            пунктир — потолок {formatNumber(picked.ceiling)}, выше него сумма не поднимется
                        </div>
                    )}
                    {run.status === 'running' && (
                        <button
                            type="button"
                            onClick={() => setRun(skip(level, run))}
                            className="mt-2 text-sm text-brand dark:text-brand-light hover:underline"
                        >
                            Промотать →
                        </button>
                    )}
                </div>
            )}

            {run.status === 'choosing' && (
                <button
                    type="button"
                    onClick={start}
                    disabled={run.picked === null}
                    className="btn-3d mt-3 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 disabled:opacity-40 focus-visible:ring-brand-light"
                >
                    ▶ Запустить
                </button>
            )}

            {/* Разбор */}
            {result && picked && (
                <div className={`mt-6 p-6 rounded-3xl border-2 text-center animate-pop-in ${
                    result.stars > 0 ? 'border-feather/40 bg-feather/5' : 'border-macaw/40 bg-macaw/5'
                }`}>
                    <div className={`text-3xl mb-2 ${result.stars > 0 ? 'text-bee' : 'text-gray-300 dark:text-gray-600'}`}>
                        {'★'.repeat(result.stars)}{'☆'.repeat(3 - result.stars)}
                    </div>
                    <div className="font-extrabold text-gray-900 dark:text-white">
                        {result.steps === null
                            ? `${picked.label} не дотянется никогда: потолок ${describeCeiling(picked)} ниже цели ${formatNumber(level.target)}`
                            : `${picked.label} взял цель за ${stepsPhrase(result.steps)}`}
                    </div>

                    <div className="text-sm mt-1">
                        {result.stars === 3
                            ? <span className="text-feather-shade dark:text-feather font-bold">🎯 Быстрее никто не мог.</span>
                            : result.steps === null
                                ? <span className="text-macaw-shade dark:text-macaw">Сумма упирается в потолок — дело не в терпении.</span>
                                : <span className="text-gray-500 dark:text-gray-400">
                                    Быстрее всех — {level.options[level.best[0]].label} за {stepsPhrase(level.par)}.
                                </span>}
                    </div>

                    <div className="mt-4 text-left text-xs text-gray-500 dark:text-gray-400 space-y-1">
                        {level.options.map((gen) => (
                            <div key={gen.label} className="flex justify-between gap-2">
                                <span className="font-mono">
                                    {gen.label}: a = {formatNumber(gen.a)}, r = {formatNumber(gen.r)}
                                </span>
                                <span>
                                    {ceilingPhrase(gen)} —{' '}
                                    {gen.steps === null
                                        ? <span className="text-cardinal">не дотянется</span>
                                        : stepsPhrase(gen.steps)}
                                </span>
                            </div>
                        ))}
                    </div>

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {result.stars < 3 && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                Ещё заход ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий заход →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К заходам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default LimitReachGame;
