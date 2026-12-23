// src/components/games/BrakeLineGame.tsx
//
// UI «Тормози по касательной» (роадмап derivatives/tangent-brake-racing).
// Аналоговая педаль и реальное время выброшены: это планирование, а не
// реакция. Игрок задаёт скорость на каждом участке, разгон и торможение
// ограничены — поэтому перед тесным поворотом сбрасывать приходится заранее.
//
// Эталон не нарисован на глаз, а выведен обратным проходом (см. track.ts), и
// потому «быстрее было нельзя» — проверяемое утверждение, а не обещание.
//
// Нарушения не прячем и не наказываем молча: план с невыполнимым разгоном
// подсвечивается сразу, с объяснением, — исправить можно до заезда.
import { useMemo, useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import { useBoardReady, useTrialPause } from '../../hooks/useBoardReady';
import { type Track } from '../../games/brakeLine/track';
import {
    createRun, isClean, nudge, problemsOf, race, scoreForRun, starsForRun,
    type BrakeRun,
} from '../../games/brakeLine/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';
import BrakeLineTrial from './BrakeLineTrial';
import { TRIAL_TRACK_ID } from '../../games/brakeLine/trial';
import { brakeLineSession } from '../../games/brakeLine/session';

interface BrakeLineGameProps {
    /** Игрок впервые на обычном поле (после примера или сразу, если его нет). */
    onBoardReady?: () => void;
    level: Track;
    bestMetric?: number | null; // рекорд: сумма скоростей (больше лучше)
    bestStars?: number;
    hasNextLevel?: boolean;
    onMove?: () => void;
    onComplete?: (result: {
        stars: 0 | 1 | 2 | 3; score: number; clean: boolean; timeMs: number;
    }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Вводный экран — один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

const W = 640;
const H = 150;
const PAD = 18;

const BrakeLineGame = ({
    onBoardReady, level, bestMetric, bestStars, hasNextLevel, onMove, onComplete, onExit, onNextLevel,
}: BrakeLineGameProps) => {
    const [run, setRun] = useState<BrakeRun>(() => createRun(level));
    const [result, setResult] = useState<{ stars: 0 | 1 | 2 | 3; score: number; clean: boolean } | null>(null);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    // Пробный пример — только перед первой трассой и один раз за сессию.
    const isTrialTrack = level.level_id === TRIAL_TRACK_ID;
    const [showTrial, setShowTrial] = useState(isTrialTrack && !brakeLineSession.trialSeen);
    useBoardReady(!showTrial, onBoardReady);
    const startedAt = useRef<number>(Date.now());
    useTrialPause(showTrial && !showIntro, startedAt); // часы стоят, только пока пример на экране

    const problems = problemsOf(level, run);
    const clean = problems.length === 0;
    const score = scoreForRun(run);

    const profileMax = useMemo(() => Math.max(...level.profile, 1), [level.profile]);
    const profileMin = useMemo(() => Math.min(...level.profile, 0), [level.profile]);
    const x = (node: number) => PAD + (node / (level.profile.length - 1)) * (W - 2 * PAD);
    const y = (value: number) =>
        H - PAD - ((value - profileMin) / Math.max(1, profileMax - profileMin)) * (H - 2 * PAD);

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startedAt.current = Date.now();
    };

    const closeTrial = () => {
        brakeLineSession.trialSeen = true;
        setShowTrial(false);
    };

    const change = (segment: number, delta: number) => {
        if (run.status !== 'planning') return;
        setRun(nudge(level, run, segment, delta));
        onMove?.();
    };

    const applyOptimalStart = () => {
        // Быстрый старт: расставить пределы участков. План будет заведомо
        // невыполнимым по разгону — и в этом весь урок.
        if (run.status !== 'planning') return;
        let next = run;
        level.limits.forEach((l, i) => { next = nudge(level, next, i, l - next.plan[i]); });
        setRun(next);
        onMove?.();
    };

    const go = () => {
        if (run.status !== 'planning') return;
        const raced = race(run);
        const stars = starsForRun(level, raced);
        setRun(raced);
        setResult({ stars, score: scoreForRun(raced), clean: isClean(level, raced) });
        onComplete?.({
            stars, score: scoreForRun(raced), clean: isClean(level, raced),
            timeMs: Date.now() - startedAt.current,
        });
    };

    const restart = () => {
        setRun(createRun(level));
        setResult(null);
        startedAt.current = Date.now();
    };

    const problemAt = (segment: number) => problems.find((p) => p.segment === segment);

    if (showTrial && !showIntro) {
        return <BrakeLineTrial onDone={closeTrial} onSkip={closeTrial} />;
    }

    return (
        <div className="max-w-3xl mx-auto">
            {/* Проводка появляется только после интро: пока правила на экране,
                вести за руку не по чему. */}
            {!showIntro && <FirstMoveHint gameId="brake_line" />}
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Как ехать</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">🏁 Идея:</span> предел скорости на участке задаёт крутизна поворота — то, насколько резко меняется наклон трассы.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🛞 Загвоздка:</span> тормоз ограничен. С девятки до тройки за один участок не сбросить — значит, начинать надо заранее.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🏆 Цель:</span> набрать наибольшую сумму скоростей, ни разу не превысив предел.</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Это план, а не гонка: правьте сколько угодно до старта. Невыполнимые куски подсвечиваются сразу.</p>
                    </div>
                    {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                    <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                        <FirstMoveSteps gameId="brake_line" />
                    </div>

                    <TeachesNote gameId="brake_line" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            {showTrial ? 'Понятно, к примеру' : 'Понятно, поехали'}
                        </button>
                        {isTrialTrack && !showTrial && (
                            <button
                                type="button"
                                data-testid="brake-trial-replay"
                                onClick={() => { introSeenThisSession = true; setShowIntro(false); setShowTrial(true); }}
                                className="mt-2 w-full h-11 rounded-2xl text-sm font-bold text-brand dark:text-brand-light hover:bg-brand/10 transition-colors"
                            >
                                Пройти пробный пример ещё раз
                            </button>
                        )}
                    </RulesFooter>
                </RulesModal>
            )}

            <div className="flex items-center justify-between mb-3">
                <button
                    type="button"
                    onClick={() => onExit?.(!!result)}
                    className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                >
                    ← К трассам
                </button>
                <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <span>Тир {level.tier}</span>
                    {typeof bestMetric === 'number' && (bestStars ?? 0) > 0 && (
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

            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">{level.title}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">{level.story}</p>

            <div className="mb-3 flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700">
                <span className="text-sm text-gray-600 dark:text-gray-300">
                    🏁 Разгон не больше +{level.accelUp}, тормоз до −{level.brakeDown} за участок. Старт {level.startSpeed}.
                </span>
                <span className={`shrink-0 font-mono text-sm font-bold ${clean ? 'text-gray-900 dark:text-white' : 'text-cardinal'}`}>
                    сумма {score}
                </span>
            </div>

            {/* Профиль трассы */}
            <div className="p-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Профиль трассы">
                    <polyline
                        points={level.profile.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
                        className="fill-none stroke-brand" strokeWidth={2.5}
                        strokeLinejoin="round" strokeLinecap="round"
                    />
                    {level.limits.map((l, i) => {
                        // Тесные участки помечаем прямо на трассе.
                        if (l >= level.maxSpeed) return null;
                        return (
                            <rect
                                key={`turn-${i}`}
                                x={x(i)} y={PAD - 12} width={x(i + 1) - x(i)} height={H - PAD - (PAD - 12)}
                                className="fill-fox" opacity={0.12}
                            />
                        );
                    })}
                    {level.profile.map((v, i) => (
                        <circle key={`n-${i}`} cx={x(i)} cy={y(v)} r={2.5} className="fill-brand" />
                    ))}
                </svg>
                <div className="text-xs text-gray-400 dark:text-gray-500 text-right">
                    оранжевым — участки, где поворот режет скорость
                </div>
            </div>

            {/* План скоростей */}
            <div className="mt-3 overflow-x-auto">
                <div className="flex gap-1 min-w-max pb-1">
                    {level.limits.map((limit, i) => {
                        const problem = problemAt(i);
                        return (
                            <div
                                key={i}
                                className={`w-14 shrink-0 rounded-xl border-2 p-1 text-center ${
                                    problem ? 'border-cardinal bg-cardinal/10'
                                        : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800'
                                }`}
                            >
                                <div className="text-[10px] text-gray-400 dark:text-gray-500">уч. {i + 1}</div>
                                <button
                                    type="button"
                                    aria-label={`Участок ${i + 1}: быстрее`}
                                    disabled={run.status !== 'planning'}
                                    onClick={() => change(i, 1)}
                                    className="w-full h-11 rounded text-brand dark:text-brand-light hover:bg-brand/10 disabled:opacity-30"
                                >
                                    ▲
                                </button>
                                <div className="font-mono text-lg font-bold text-gray-900 dark:text-white leading-none">
                                    {run.plan[i]}
                                </div>
                                <button
                                    type="button"
                                    aria-label={`Участок ${i + 1}: медленнее`}
                                    disabled={run.status !== 'planning'}
                                    onClick={() => change(i, -1)}
                                    className="w-full h-11 rounded text-brand dark:text-brand-light hover:bg-brand/10 disabled:opacity-30"
                                >
                                    ▼
                                </button>
                                <div className={`text-[10px] ${limit < level.maxSpeed ? 'text-fox font-bold' : 'text-gray-400 dark:text-gray-500'}`}>
                                    ≤ {limit}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* Что не так с планом */}
            {!result && problems.length > 0 && (
                <ul className="mt-3 space-y-1">
                    {problems.slice(0, 3).map((p) => (
                        <li key={`${p.segment}-${p.kind}`} className="text-sm text-cardinal">
                            Участок {p.segment + 1}: {p.message}
                        </li>
                    ))}
                    {problems.length > 3 && (
                        <li className="text-xs text-gray-400 dark:text-gray-500">…и ещё {problems.length - 3}</li>
                    )}
                </ul>
            )}

            {!result && (
                <div className="mt-3 grid grid-cols-3 gap-2">
                    <button
                        type="button"
                        onClick={applyOptimalStart}
                        className="btn-3d h-11 text-sm bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 focus-visible:ring-gray-300"
                    >
                        По пределам
                    </button>
                    <button
                        type="button"
                        onClick={restart}
                        className="btn-3d h-11 text-sm bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 focus-visible:ring-gray-300"
                    >
                        ↺ Сбросить
                    </button>
                    <button
                        type="button"
                        onClick={go}
                        className={`btn-3d h-11 text-sm text-white ${
                            clean ? 'bg-feather hover:brightness-105 border-feather-shade focus-visible:ring-feather-light'
                                : 'bg-brand hover:bg-brand-dark border-brand-deep focus-visible:ring-brand-light'
                        }`}
                    >
                        🏁 Заезд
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
                        {result.clean
                            ? `Заезд чистый, сумма скоростей ${result.score}`
                            : 'Заезд не состоялся: план невыполним'}
                    </div>

                    <div className="text-sm mt-1">
                        {result.stars === 3
                            ? <span className="text-feather-shade dark:text-feather font-bold">🏁 Быстрее было нельзя — это и есть предел трассы.</span>
                            : result.clean
                                ? <span className="text-gray-500 dark:text-gray-400">Лучшее возможное — {level.par}.</span>
                                : <span className="text-macaw-shade dark:text-macaw">{problems[0]?.message}</span>}
                    </div>

                    <div className="mt-4 overflow-x-auto">
                        <table className="min-w-max mx-auto text-xs font-mono">
                            <tbody>
                                <tr className="text-gray-400 dark:text-gray-500">
                                    <td className="pr-2 text-left">участок</td>
                                    {level.limits.map((_, i) => <td key={i} className="px-1.5">{i + 1}</td>)}
                                </tr>
                                <tr className="text-fox">
                                    <td className="pr-2 text-left">предел</td>
                                    {level.limits.map((l, i) => <td key={i} className="px-1.5">{l}</td>)}
                                </tr>
                                <tr className="text-gray-700 dark:text-gray-200">
                                    <td className="pr-2 text-left">ваш план</td>
                                    {run.plan.map((v, i) => (
                                        <td key={i} className={`px-1.5 ${problemAt(i) ? 'text-cardinal font-bold' : ''}`}>{v}</td>
                                    ))}
                                </tr>
                                <tr className="text-bee">
                                    <td className="pr-2 text-left">лучший</td>
                                    {level.optimal.map((v, i) => <td key={i} className="px-1.5">{v}</td>)}
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {result.stars < 3 && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                Ещё заезд ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующая трасса →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К трассам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default BrakeLineGame;
