// src/components/games/TangentBeatGame.tsx
//
// UI «Тангенса на бите» (роадмап derivatives/tangent-rhythm).
//
// Аудио: лицензионной музыки нет, поэтому бит СИНТЕЗИРУЕТСЯ — короткий клик
// осциллятором Web Audio. Прав это не требует. AudioContext создаётся только
// по нажатию кнопки (иначе браузер его не разрешит) и обёрнут в try/catch:
// без звука игра работает полностью, просто молча.
//
// Реакция: игрок размечает чарт ЗАРАНЕЕ, метроном лишь проигрывает разметку и
// показывает попадания. Бит задаёт темп разбора, а не проверяет скорость руки.
//
// Математика — та, которой в проекте не было: точки, где касательной нет. Бит
// в узле может оказаться и настоящим изломом, и ложным углом.
import { useCallback, useEffect, useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import { useBoardReady, useTrialPause } from '../../hooks/useBoardReady';
import {
    LANES, LANE_ICON, LANE_TITLE, beatX, formatSlope, missesPhrase, slopeAt,
    type Chart, type Lane,
} from '../../games/tangentBeat/chart';
import {
    advance, beatIntervalMs, createRun, hitsOf, isComplete, isHit, mark, skip,
    start, starsForRun,
    type BeatRun,
} from '../../games/tangentBeat/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';
import { GRAPH_H, GRAPH_PAD_V, GRAPH_W, graphScale } from '../../games/tangentBeat/graph';
import { TRIAL_CHART_ID } from '../../games/tangentBeat/trial';
import { tangentBeatSession } from '../../games/tangentBeat/session';
import TangentBeatTrial from './TangentBeatTrial';

interface TangentBeatGameProps {
    /** Игрок впервые на обычном поле (после примера или сразу, если его нет). */
    onBoardReady?: () => void;
    level: Chart;
    bestMetric?: number | null; // рекорд: сколько битов промахнулись
    bestStars?: number;
    hasNextLevel?: boolean;
    onMove?: () => void;
    onComplete?: (result: {
        stars: 0 | 1 | 2 | 3; hits: number; total: number; timeMs: number;
    }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Вводный экран — один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

const W = GRAPH_W;
const H = GRAPH_H;
const PAD_V = GRAPH_PAD_V;

/** Короткий клик метронома. Молча ничего не делает, если звук недоступен. */
const playClick = (ctx: AudioContext | null, accent: boolean) => {
    if (!ctx) return;
    try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = accent ? 1200 : 800;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.09);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.1);
    } catch {
        /* звук — украшение, игра без него полна */
    }
};

const TangentBeatGame = ({
    onBoardReady, level, bestMetric, bestStars, hasNextLevel, onMove, onComplete, onExit, onNextLevel,
}: TangentBeatGameProps) => {
    const [run, setRun] = useState<BeatRun>(() => createRun(level));
    const [active, setActive] = useState(0);
    const [sound, setSound] = useState(true);
    const [result, setResult] = useState<{ stars: 0 | 1 | 2 | 3; hits: number } | null>(null);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    // Пробный бит — только перед «Первым чартом», один раз за сессию.
    const isTrialChart = level.level_id === TRIAL_CHART_ID;
    const [showTrial, setShowTrial] = useState(isTrialChart && !tangentBeatSession.trialSeen);
    useBoardReady(!showTrial, onBoardReady);
    const startedAt = useRef<number>(Date.now());
    useTrialPause(showTrial && !showIntro, startedAt); // часы стоят, только пока пример на экране
    const audioRef = useRef<AudioContext | null>(null);
    const reported = useRef(false);

    const { x, y } = graphScale(level.profile, level.segments);

    // Прогон метронома: по одному биту в такт, со щелчком.
    useEffect(() => {
        if (run.status !== 'playing') return;
        const timer = setTimeout(() => {
            playClick(audioRef.current, run.played === 0);
            setRun((prev) => advance(level, prev));
        }, beatIntervalMs(level));
        return () => clearTimeout(timer);
    }, [run, level]);

    useEffect(() => {
        if (run.status !== 'done' || reported.current) return;
        reported.current = true;
        const stars = starsForRun(level, run);
        const hits = hitsOf(level, run);
        setResult({ stars, hits });
        onComplete?.({ stars, hits, total: level.beats.length, timeMs: Date.now() - startedAt.current });
    }, [run, level, onComplete]);

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startedAt.current = Date.now();
    };

    const openTrial = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        setShowTrial(true);
    };

    const closeTrial = () => {
        tangentBeatSession.trialSeen = true;
        setShowTrial(false);
    };

    const put = (lane: Lane) => {
        if (run.status !== 'marking') return;
        setRun(mark(level, run, active, lane));
        onMove?.();
        setActive((a) => Math.min(level.beats.length - 1, a + 1));
    };

    const launch = useCallback(() => {
        if (!isComplete(run)) return;
        if (sound && !audioRef.current) {
            try {
                const Ctor = window.AudioContext
                    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
                audioRef.current = Ctor ? new Ctor() : null;
            } catch {
                audioRef.current = null;
            }
        }
        setRun(start(run));
    }, [run, sound]);

    const restart = () => {
        reported.current = false;
        setRun(createRun(level));
        setActive(0);
        setResult(null);
        startedAt.current = Date.now();
    };

    // Пробный бит вместо поля чарта; разметка чарта при этом сохраняется.
    if (showTrial && !showIntro) {
        return <TangentBeatTrial onDone={closeTrial} onSkip={closeTrial} />;
    }

    // Во время прогона подсвечен проигранный бит, при разметке — выбранный.
    const spotlight = run.status === 'marking' ? active : Math.max(0, run.played - 1);

    return (
        <div className="max-w-3xl mx-auto">
            {/* Проводка появляется только после интро: пока правила на экране,
                вести за руку не по чему. */}
            {!showIntro && <FirstMoveHint gameId="tangent_beat" />}
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Как размечать</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">🎵 Идея:</span> на каждый бит приходится своя точка графика. Скажите, какой там наклон — и метроном проиграет вашу разметку.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">✕ Излом:</span> если бит стоит в узле, где слева и справа наклоны разные, касательной там нет вовсе. Но узел бывает и ровным — тогда наклон обычный.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🕹 Порядок:</span> сначала размечаете весь чарт, потом запускаете. Успевать за битом не нужно — он только показывает результат.</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Звук — синтезированный щелчок, его можно выключить.</p>
                    </div>
                    {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                    <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                        <FirstMoveSteps gameId="tangent_beat" />
                    </div>

                    <TeachesNote gameId="tangent_beat" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            {showTrial ? 'Понятно, к пробному биту' : 'Понятно, размечаем'}
                        </button>
                        {isTrialChart && !showTrial && run.status === 'marking' && (
                            <button
                                type="button"
                                onClick={openTrial}
                                data-testid="beat-trial-replay"
                                className="mt-3 w-full text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors"
                            >
                                Пройти пробный бит ещё раз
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
                    ← К чартам
                </button>
                <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <span>Тир {level.tier} · {level.bpm} уд/мин</span>
                    {typeof bestMetric === 'number' && (bestStars ?? 0) > 0 && (
                        <span className="text-gray-400 dark:text-gray-500">
                            · рекорд {bestMetric === 0 ? 'без промахов' : missesPhrase(bestMetric)}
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

            {/* График с битами */}
            <div className="p-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="График функции с битами">
                    <polyline
                        points={level.profile.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
                        className="fill-none stroke-brand" strokeWidth={2.5}
                        strokeLinejoin="round" strokeLinecap="round"
                    />
                    {level.profile.map((v, i) => (
                        <circle key={`n-${i}`} cx={x(i)} cy={y(v)} r={2.5} className="fill-brand" />
                    ))}

                    {level.beats.map((beat, i) => {
                        const bx = x(beatX(beat));
                        const on = i === spotlight;
                        const shown = result || run.status !== 'marking';
                        const hit = isHit(level, run, i);
                        const colour = shown && run.played > i
                            ? (hit ? 'stroke-feather' : 'stroke-cardinal')
                            : on ? 'stroke-bee' : 'stroke-gray-300 dark:stroke-gray-600';
                        return (
                            <g key={`b-${i}`}>
                                <line x1={bx} y1={PAD_V - 12} x2={bx} y2={H - PAD_V + 6}
                                    className={colour} strokeWidth={on ? 3 : 2} strokeDasharray="4 3" />
                                <circle cx={bx} cy={PAD_V - 14} r={on ? 7 : 5}
                                    className={colour.replace('stroke-', 'fill-')} />
                                <text x={bx} y={H - 4} textAnchor="middle"
                                    className="fill-gray-400 dark:fill-gray-500" fontSize={10}>{i + 1}</text>
                            </g>
                        );
                    })}
                </svg>
            </div>

            {/* Разметка */}
            <div className="mt-3 flex flex-wrap gap-2">
                {level.beats.map((_, i) => {
                    const m = run.marks[i];
                    const shown = run.played > i;
                    return (
                        <button
                            key={`m-${i}`}
                            type="button"
                            aria-label={`Бит ${i + 1}${m ? `, отмечено: ${LANE_TITLE[m]}` : ', не отмечен'}`}
                            aria-pressed={i === active}
                            disabled={run.status !== 'marking'}
                            onClick={() => setActive(i)}
                            className={`w-20 rounded-xl border-2 p-1 text-center ${
                                shown
                                    ? (isHit(level, run, i) ? 'border-feather bg-feather/10' : 'border-cardinal bg-cardinal/10')
                                    : i === active
                                        ? 'border-brand bg-brand/10'
                                        : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800'
                            }`}
                        >
                            <div className="text-[10px] text-gray-400 dark:text-gray-500">бит {i + 1}</div>
                            <div className="text-lg leading-none text-gray-900 dark:text-white">
                                {m ? LANE_ICON[m] : '·'}
                            </div>
                            <div className="text-[10px] text-gray-500 dark:text-gray-400 truncate">
                                {m ? LANE_TITLE[m] : '—'}
                            </div>
                        </button>
                    );
                })}
            </div>

            {run.status === 'marking' && (
                <>
                    <div className="mt-3 text-sm text-gray-600 dark:text-gray-300">
                        Бит {active + 1} стоит {level.beats[active].kind === 'node'
                            ? `в узле ${level.beats[active].index}`
                            : `посреди отрезка ${level.beats[active].index + 1}`}. Какой там наклон?
                    </div>
                    <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {LANES.map((lane) => (
                            <button
                                key={lane}
                                type="button"
                                aria-label={LANE_TITLE[lane]}
                                onClick={() => put(lane)}
                                className="btn-3d h-11 text-sm bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light hover:border-brand focus-visible:ring-brand-light"
                            >
                                {LANE_ICON[lane]} {LANE_TITLE[lane]}
                            </button>
                        ))}
                    </div>

                    <div className="mt-3 flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setSound((s) => !s)}
                            aria-pressed={sound}
                            className="btn-3d h-11 px-4 text-sm bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 focus-visible:ring-gray-300"
                        >
                            ♪ звук: {sound ? 'вкл' : 'выкл'}
                        </button>
                        <button
                            type="button"
                            onClick={launch}
                            disabled={!isComplete(run)}
                            className="btn-3d h-11 flex-1 text-sm bg-brand hover:bg-brand-dark border-brand-deep text-white disabled:opacity-40 focus-visible:ring-brand-light"
                        >
                            ▶ Запустить метроном
                        </button>
                    </div>
                    {!isComplete(run) && (
                        <p className="mt-2 text-xs text-center text-gray-400 dark:text-gray-500">
                            Разметьте все биты — метроном проигрывает готовый чарт.
                        </p>
                    )}
                </>
            )}

            {run.status === 'playing' && (
                <div className="mt-3 flex items-center justify-between text-sm">
                    <span className="text-gray-600 dark:text-gray-300">Бит {run.played} из {level.beats.length}</span>
                    <button
                        type="button"
                        onClick={() => setRun(skip(level, run))}
                        className="text-brand dark:text-brand-light hover:underline"
                    >
                        Промотать →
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
                        {result.hits} из {level.beats.length} верно
                    </div>
                    <div className="text-sm mt-1">
                        {result.stars === 3
                            ? <span className="text-feather-shade dark:text-feather font-bold">🎵 Весь чарт разобран верно.</span>
                            : <span className="text-macaw-shade dark:text-macaw">Ниже видно, где наклон был другим.</span>}
                    </div>

                    <div className="mt-4 space-y-1 text-left text-xs">
                        {level.beats.map((beat, i) => {
                            const slope = slopeAt(level.profile, beat);
                            const ok = isHit(level, run, i);
                            return (
                                <div key={`r-${i}`} className={ok ? 'text-gray-500 dark:text-gray-400' : 'text-cardinal'}>
                                    Бит {i + 1} ({beat.kind === 'node' ? `узел ${beat.index}` : `отрезок ${beat.index + 1}`}):{' '}
                                    {ok ? '✓ ' : '✗ '}
                                    {run.marks[i] ? LANE_TITLE[run.marks[i]!] : '—'}
                                    {!ok && ` → ${LANE_TITLE[level.answers[i]]}`}
                                    {slope === null
                                        ? ' — слева и справа наклоны разные, касательной нет'
                                        : ` — наклон ${formatSlope(slope)}`}
                                </div>
                            );
                        })}
                    </div>

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {result.stars < 3 && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                Ещё раз ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий чарт →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К чартам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default TangentBeatGame;
