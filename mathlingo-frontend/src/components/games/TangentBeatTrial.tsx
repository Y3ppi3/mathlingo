// src/components/games/TangentBeatTrial.tsx
//
// Пробный бит перед «Первым чартом». Тот же график и масштаб (games/tangentBeat/
// graph.ts), подсвечены точка бита и отрезок вокруг неё. Шаг 1 — куда идёт
// линия; шаг 2 — на том же отрезке «1 деление вправо, 2 вверх», выбрать
// крутизну. Проверка — правила наклона игры (games/tangentBeat/trial.ts).
// Метроном не запускается. Наружу — только «пример закончен / пропущен»:
// ни счёта, ни звёзд, ни прогресса, ни телеметрии.
import { useEffect, useState } from 'react';
import { LANE_ICON, LANE_TITLE, beatX } from '../../games/tangentBeat/chart';
import { GRAPH_H, GRAPH_PAD_V, GRAPH_W, graphScale } from '../../games/tangentBeat/graph';
import {
    DIRECTIONS, DIRECTION_TITLE, STEEPNESS, TRIAL_BEAT, TRIAL_CHART, TRIAL_RISE,
    answerDirection, answerSteepness, createTrial, type Direction,
} from '../../games/tangentBeat/trial';

const DIRECTION_ICON: Record<Direction, string> = { up: '↑', flat: '→', down: '↓' };

/** Узкий экран: график целиком сжался бы вдвое и подписи стали бы нечитаемы. */
const NARROW = '(max-width: 639px)';
const isNarrow = () => typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches;
const useNarrow = () => {
    const [narrow, setNarrow] = useState(isNarrow);
    useEffect(() => {
        const mq = typeof window.matchMedia === 'function' ? window.matchMedia(NARROW) : null;
        const onChange = () => setNarrow(isNarrow());
        mq?.addEventListener?.('change', onChange);
        return () => mq?.removeEventListener?.('change', onChange);
    }, []);
    return narrow;
};

/** На узком экране — тот же график, но фрагмент вокруг бита (первые 2,4 деления). */
const NARROW_SPAN = 2.4;

interface TangentBeatTrialProps {
    onDone: () => void;
    onSkip: () => void;
}

const TangentBeatTrial = ({ onDone, onSkip }: TangentBeatTrialProps) => {
    const [state, setState] = useState(createTrial);
    const narrow = useNarrow();
    const { profile, segments } = TRIAL_CHART;
    const { x, y, lo, hi } = graphScale(profile, segments);
    const seg = TRIAL_BEAT.index;
    const bx = x(beatX(TRIAL_BEAT));
    const by = (y(profile[seg]) + y(profile[seg + 1])) / 2;
    const showRise = state.step !== 1;
    const x0 = x(seg); const x1 = x(seg + 1);
    const y0 = y(profile[seg]); const y1 = y(profile[seg] + TRIAL_RISE);
    const viewW = narrow ? Math.round(x(seg + NARROW_SPAN)) : GRAPH_W;

    return (
        <div className="max-w-3xl mx-auto" data-testid="beat-trial">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-brand">Пробный бит</div>
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                        {state.step === 1 ? 'Куда идёт линия?' : 'Насколько круто?'}
                    </h2>
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                        Пример перед «{TRIAL_CHART.title}»: без метронома, на счёт, звёзды и прогресс не влияет.
                    </p>
                </div>
                {state.step !== 'done' && (
                    <button
                        type="button"
                        onClick={onSkip}
                        data-testid="beat-trial-skip"
                        className="text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors"
                    >
                        Пропустить пример
                    </button>
                )}
            </div>

            <div className="p-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <svg viewBox={`0 0 ${viewW} ${GRAPH_H}`} className="w-full" role="img"
                    aria-label="График первого чарта: подсвечены бит и отрезок вокруг него" data-testid="beat-trial-graph">
                    {/* Деления: по x — узлы, по y — целые значения. */}
                    {Array.from({ length: segments + 1 }, (_, i) => (
                        <line key={`gx-${i}`} x1={x(i)} x2={x(i)} y1={y(hi)} y2={y(lo)}
                            className="stroke-gray-200 dark:stroke-gray-700" strokeWidth={1} />
                    ))}
                    {Array.from({ length: hi - lo + 1 }, (_, k) => (
                        <g key={`gy-${k}`}>
                            <line x1={x(0)} x2={x(segments)} y1={y(lo + k)} y2={y(lo + k)}
                                className="stroke-gray-200 dark:stroke-gray-700" strokeWidth={1} />
                            <text x={x(0) - 8} y={y(lo + k) + 3} textAnchor="end" fontSize={10}
                                className="fill-gray-400 dark:fill-gray-500">{lo + k}</text>
                        </g>
                    ))}

                    <polyline
                        points={profile.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
                        className="fill-none stroke-brand opacity-30" strokeWidth={2.5}
                        strokeLinejoin="round" strokeLinecap="round"
                    />
                    {/* Отрезок вокруг бита. */}
                    <line data-testid="beat-trial-segment" x1={x0} y1={y(profile[seg])} x2={x1} y2={y(profile[seg + 1])}
                        className="stroke-bee" strokeWidth={6} strokeLinecap="round" />
                    {/* Точка бита. */}
                    <line x1={bx} y1={GRAPH_PAD_V - 12} x2={bx} y2={GRAPH_H - GRAPH_PAD_V + 6}
                        className="stroke-bee" strokeWidth={3} strokeDasharray="4 3" />
                    <circle data-testid="beat-trial-point" cx={bx} cy={by} r={7} className="fill-bee stroke-white" strokeWidth={2} />

                    {showRise && (
                        <g data-testid="beat-trial-rise">
                            <line x1={x0} y1={y0} x2={x1} y2={y0} className="stroke-macaw" strokeWidth={2.5} strokeDasharray="6 4" />
                            <line x1={x1} y1={y0} x2={x1} y2={y1} className="stroke-feather" strokeWidth={2.5} strokeDasharray="6 4" />
                            <text x={(x0 + x1) / 2} y={y0 + 16} textAnchor="middle" fontSize={12} fontWeight={700}
                                className="fill-macaw-shade dark:fill-macaw">1 деление вправо</text>
                            <text x={x1 + 8} y={(y0 + y1) / 2 + 4} fontSize={12} fontWeight={700}
                                className="fill-feather-shade dark:fill-feather">{TRIAL_RISE} вверх</text>
                        </g>
                    )}
                </svg>
                {showRise && (
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-bold" data-testid="beat-trial-rise-legend">
                        <span className="text-macaw-shade dark:text-macaw">→ 1 деление вправо</span>
                        <span className="text-feather-shade dark:text-feather">↑ {TRIAL_RISE} вверх</span>
                    </div>
                )}
            </div>

            <div className="mt-3 text-sm text-gray-600 dark:text-gray-300">
                {state.step === 1
                    ? 'Бит стоит посреди подсвеченного отрезка. Ведите взглядом слева направо: куда идёт линия?'
                    : state.step === 2
                        ? `На том же отрезке: 1 деление вправо — ${TRIAL_RISE} вверх. Какая это крутизна?`
                        : 'Готово — дальше обычный чарт: так же размечаете каждый бит, а метроном проигрывает разметку.'}
            </div>

            {state.step === 1 && (
                <div className="mt-2 grid grid-cols-3 gap-2">
                    {DIRECTIONS.map((d) => (
                        <button key={d} type="button" data-testid={`beat-trial-dir-${d}`}
                            onClick={() => setState((s) => answerDirection(s, d))}
                            className="btn-3d h-11 text-sm bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light hover:border-brand focus-visible:ring-brand-light">
                            {DIRECTION_ICON[d]} {DIRECTION_TITLE[d]}
                        </button>
                    ))}
                </div>
            )}

            {state.step === 2 && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                    {STEEPNESS.map((lane) => (
                        <button key={lane} type="button" data-testid={`beat-trial-lane-${lane}`}
                            onClick={() => setState((s) => answerSteepness(s, lane))}
                            className="btn-3d h-11 text-sm bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light hover:border-brand focus-visible:ring-brand-light">
                            {LANE_ICON[lane]} {LANE_TITLE[lane]}
                        </button>
                    ))}
                </div>
            )}

            {state.answer && (
                <div role="status" data-testid="beat-trial-feedback" data-correct={state.answer.correct}
                    className={`mt-3 rounded-2xl border-2 p-3 text-sm text-gray-800 dark:text-gray-100 ${
                        state.answer.correct ? 'border-feather bg-feather/10' : 'border-fox bg-fox/10'
                    }`}>
                    {state.answer.explanation}
                </div>
            )}

            {state.step === 'done' && (
                <button type="button" onClick={onDone} data-testid="beat-trial-continue"
                    className="btn-3d mt-4 w-full h-11 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light">
                    К первому чарту →
                </button>
            )}
        </div>
    );
};

export default TangentBeatTrial;
