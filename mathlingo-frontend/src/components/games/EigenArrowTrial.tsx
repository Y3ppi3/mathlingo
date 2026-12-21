// src/components/games/EigenArrowTrial.tsx
//
// Пробное умножение перед первым прогнозом «Стрелки Судьбы». Одно бесплатное
// умножение A·v на отдельном экране: обе стрелки, расписанное произведение и
// связь с прогнозом после нескольких шагов (games/eigenArrow/trial.ts).
// Наружу — только «пример закончен / пропущен»: ни тиков, ни звёзд, ни
// прогресса, ни телеметрии.
import { useState } from 'react';
import {
    TRIAL_EXPLANATION, TRIAL_MATRIX, TRIAL_START, forecastText, productText, trialChain, vecText,
} from '../../games/eigenArrow/trial';
import type { Vec2 } from '../../games/eigenArrow/vector';

interface EigenArrowTrialProps {
    onDone: () => void;
    onSkip: () => void;
}

// Плоскость: начало координат слева внизу, единица — 60 px.
const VIEW_W = 260;
const VIEW_H = 150;
const OX = 30;
const OY = 125;
const UNIT = 60;
const px = (v: Vec2): [number, number] => [OX + v[0] * UNIT, OY - v[1] * UNIT];

const Arrow = ({ v, className, testId, dashed = false }: {
    v: Vec2; className: string; testId: string; dashed?: boolean;
}) => {
    const [x, y] = px(v);
    const angle = Math.atan2(OY - y, x - OX);
    const head = (da: number): string =>
        `${x - 10 * Math.cos(angle + da)},${y + 10 * Math.sin(angle + da)}`;
    return (
        <g data-testid={testId} className={className}>
            <line x1={OX} y1={OY} x2={x} y2={y} strokeWidth={3.5} strokeLinecap="round"
                strokeDasharray={dashed ? '6 5' : undefined} className="stroke-current" />
            <polygon points={`${x},${y} ${head(0.45)} ${head(-0.45)}`} className="fill-current" />
            <text x={x + 6} y={y - 6} className="fill-current text-[12px] font-bold">{vecText(v)}</text>
        </g>
    );
};

const EigenArrowTrial = ({ onDone, onSkip }: EigenArrowTrialProps) => {
    const [multiplied, setMultiplied] = useState(false);
    const [, after] = trialChain(1);

    return (
        <div className="max-w-xl mx-auto" data-testid="eigen-trial">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-brand">Пробное умножение</div>
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Что делает одно умножение?</h2>
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                        Отдельный пример: тиков не тратит, на звёзды и прогресс не влияет.
                    </p>
                </div>
                {!multiplied && (
                    <button type="button" onClick={onSkip} data-testid="eigen-trial-skip"
                        className="text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors">
                        Пропустить пример
                    </button>
                )}
            </div>

            <div className="flex flex-wrap items-center gap-4 p-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <div className="font-mono text-sm text-gray-700 dark:text-gray-200 leading-tight" aria-label="Матрица A">
                    <div>A = [{TRIAL_MATRIX[0][0]} {TRIAL_MATRIX[0][1]}]</div>
                    <div className="pl-[1.7rem]">[{TRIAL_MATRIX[1][0]} {TRIAL_MATRIX[1][1]}]</div>
                </div>
                <div className="text-sm text-gray-600 dark:text-gray-300">
                    Диагональ (2, 1): горизонталь умножается на 2, вертикаль — на 1.
                    Вектор v = {vecText(TRIAL_START)}.
                </div>
            </div>

            <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="mt-3 w-full max-w-md mx-auto block" role="img"
                data-testid="eigen-trial-plane"
                aria-label={multiplied
                    ? `Стрелки v = ${vecText(TRIAL_START)} и A·v = ${vecText(after)}`
                    : `Стрелка v = ${vecText(TRIAL_START)}`}>
                {[0, 1, 2, 3].map((k) => (
                    <line key={`v${k}`} x1={OX + k * UNIT} y1={OY - 1.6 * UNIT} x2={OX + k * UNIT} y2={OY}
                        className="stroke-gray-200 dark:stroke-gray-700" strokeWidth={1} />
                ))}
                {[0, 1].map((k) => (
                    <line key={`h${k}`} x1={OX} y1={OY - k * UNIT} x2={VIEW_W - 8} y2={OY - k * UNIT}
                        className={k === 0 ? 'stroke-gray-400 dark:stroke-gray-500' : 'stroke-gray-200 dark:stroke-gray-700'}
                        strokeWidth={k === 0 ? 1.5 : 1} />
                ))}
                <line x1={OX} y1={OY} x2={OX} y2={8} className="stroke-gray-400 dark:stroke-gray-500" strokeWidth={1.5} />
                <Arrow v={TRIAL_START} testId="eigen-trial-before" dashed={multiplied}
                    className={multiplied ? 'text-gray-400 dark:text-gray-500' : 'text-brand dark:text-brand-light'} />
                {multiplied && <Arrow v={after} testId="eigen-trial-after" className="text-feather-shade dark:text-feather" />}
            </svg>

            {!multiplied ? (
                <button type="button" onClick={() => setMultiplied(true)} data-testid="eigen-trial-multiply"
                    className="btn-3d mt-3 w-full h-11 text-sm bg-brand hover:bg-brand-dark border-brand-deep text-white focus-visible:ring-brand-light">
                    Умножить: A · v (бесплатно)
                </button>
            ) : (
                <>
                    <div role="status" data-testid="eigen-trial-feedback"
                        className="mt-3 rounded-2xl border-2 border-feather bg-feather/10 p-3 text-sm text-gray-800 dark:text-gray-100 space-y-2">
                        <p className="font-mono">A · {vecText(TRIAL_START)} = {productText(TRIAL_START)}</p>
                        <p>{TRIAL_EXPLANATION}</p>
                        <p data-testid="eigen-trial-forecast">{forecastText()}</p>
                    </div>
                    <button type="button" onClick={onDone} data-testid="eigen-trial-continue"
                        className="btn-3d mt-4 w-full h-11 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light">
                        К прогнозу →
                    </button>
                </>
            )}
        </div>
    );
};

export default EigenArrowTrial;
