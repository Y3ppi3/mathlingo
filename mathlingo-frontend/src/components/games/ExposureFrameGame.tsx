// src/components/games/ExposureFrameGame.tsx
//
// UI «Выдержки» (роадмап integrals/exposure-timing, без реального времени).
// Игрок двигает два края затвора по кривой яркости и смотрит, как площадь под
// окном набегает к целевому диапазону. Крючок — гольф: в диапазон попадает
// много окон, но три звезды даёт самое короткое, а короткое означает «там, где
// ярче». Ради этого и приходится читать график, а не подбирать наугад.
//
// Реальное время из роадмапа выброшено сознательно: §6 Q2 сам предупреждает,
// что иначе выйдет упражнение на точность тайминга вместо оценки площади.
//
// Закрашенная площадь под окном — главная картинка экрана: именно её и
// означает определённый интеграл. Вся математика — в чистом
// src/games/exposureFrame; сеть — на странице.
import { useMemo, useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import { type Frame, exposure2, formatUnits, windowLength } from '../../games/exposureFrame/frame';
import {
    createRun, currentExposure2, isInBand, moveClose, moveOpen, shoot, starsForRun, windowOf,
    type FrameRun,
} from '../../games/exposureFrame/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';

interface ExposureFrameGameProps {
    level: Frame;
    bestMetric?: number | null; // рекорд: длина выдержки в минутах
    bestStars?: number;         // без звёзд рекорда не бывает — кадр был испорчен
    hasNextLevel?: boolean;
    onMove?: () => void;
    onComplete?: (result: {
        stars: 0 | 1 | 2 | 3; length: number; exposure2: number; inBand: boolean; timeMs: number;
    }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Вводный экран — один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

const W = 640;
const H = 240;
const PAD_L = 44;
const PAD_R = 16;
const PAD_T = 16;
const BASE = H - 34;

const ExposureFrameGame = ({
    level, bestMetric, bestStars, hasNextLevel, onMove, onComplete, onExit, onNextLevel,
}: ExposureFrameGameProps) => {
    const [run, setRun] = useState<FrameRun>(createRun);
    const [result, setResult] = useState<{ stars: 0 | 1 | 2 | 3; length: number } | null>(null);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const startedAt = useRef<number>(Date.now());

    const maxBright = useMemo(() => Math.max(...level.brightness, 1), [level.brightness]);
    const x = (minute: number) => PAD_L + (minute / level.minutes) * (W - PAD_L - PAD_R);
    const y = (value: number) => PAD_T + (1 - value / maxBright) * (BASE - PAD_T);

    const current2 = currentExposure2(level, run);
    const length = windowLength(windowOf(run));
    const under = current2 < level.lo2;
    const over = current2 > level.hi2;
    const fits = !under && !over;

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startedAt.current = Date.now();
    };

    const nudge = (which: 'open' | 'close', delta: number) => {
        if (run.status !== 'aiming') return;
        setRun((prev) => (which === 'open'
            ? moveOpen(level, prev, prev.open + delta)
            : moveClose(level, prev, prev.close + delta)));
        onMove?.();
    };

    const takeShot = () => {
        if (run.status !== 'aiming') return;
        const shotRun = shoot(run);
        const stars = starsForRun(level, shotRun);
        setRun(shotRun);
        setResult({ stars, length: windowLength(windowOf(shotRun)) });
        onComplete?.({
            stars,
            length: windowLength(windowOf(shotRun)),
            exposure2: currentExposure2(level, shotRun),
            inBand: isInBand(level, shotRun),
            timeMs: Date.now() - startedAt.current,
        });
    };

    const restart = () => {
        setRun(createRun());
        setResult(null);
        startedAt.current = Date.now();
    };

    // Линия яркости целиком и закрашенная площадь под текущим окном.
    const curve = level.brightness.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    const areaPoints = (open: number, close: number): string => {
        if (close <= open) return '';
        const top = level.brightness
            .slice(open, close + 1)
            .map((v, i) => `${x(open + i)},${y(v)}`)
            .join(' ');
        return `${x(open)},${BASE} ${top} ${x(close)},${BASE}`;
    };

    // Полоса «сколько набрано»: шкала с запасом, чтобы пересвет был виден,
    // а не упирался в конец дорожки.
    const scale2 = Math.max(level.hi2 * 1.45, current2 * 1.05, 1);
    const pct = (v2: number) => `${Math.min(100, (v2 / scale2) * 100)}%`;

    const fillClass = fits ? 'bg-feather' : over ? 'bg-cardinal' : 'bg-fox';
    const areaClass = result
        ? (fits ? 'fill-feather' : over ? 'fill-cardinal' : 'fill-fox')
        : 'fill-brand';

    const reveal = result && result.stars < 3 ? level.best[0] : null;

    const hint = (() => {
        if (result) return null;
        if (length === 0) return 'Затвор закрыт. Раздвиньте края — площадь под окном начнёт набираться.';
        if (under) return 'Недосвет: площади пока мало.';
        if (over) return 'Пересвет: площади уже больше, чем нужно.';
        return 'В диапазоне. А короче получится?';
    })();

    return (
        <div className="max-w-3xl mx-auto">
            {/* Проводка появляется только после интро: пока правила на экране,
                вести за руку не по чему. */}
            {!showIntro && <FirstMoveHint gameId="exposure_frame" />}
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Как снимать кадр</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">📷 Идея:</span> экспозиция кадра — это площадь под кривой яркости между открытием и закрытием затвора. Тот самый определённый интеграл.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🎯 Цель:</span> попасть площадью в заданный диапазон. Меньше — недосвет, больше — пересвет.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🏁 Гольф:</span> подходящих окон обычно несколько. Три звезды — за самую <b>короткую</b> выдержку. А короткая выдержка бывает только там, где ярче.</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Края двигаются по минутам. Промахнулись — покажем, где было самое короткое окно.</p>
                    </div>
                    {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                    <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                        <FirstMoveSteps gameId="exposure_frame" />
                    </div>

                    <TeachesNote gameId="exposure_frame" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            Понятно, снимаем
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
                    ← К кадрам
                </button>
                <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <span>Тир {level.tier}</span>
                    {typeof bestMetric === 'number' && (bestStars ?? 0) > 0 && (
                        <span className="text-gray-400 dark:text-gray-500">· рекорд {bestMetric} мин</span>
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
                    📷 Наберите площадь в диапазоне — и как можно короче.
                </span>
                <span className="shrink-0 font-mono text-xs text-gray-500 dark:text-gray-400">
                    цель {formatUnits(level.lo2)}…{formatUnits(level.hi2)}
                </span>
            </div>

            {/* График яркости с закрашенной площадью окна */}
            <div className="p-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img"
                    aria-label={`Яркость по минутам, окно затвора с ${run.open} по ${run.close} минуту`}>
                    {/* Сетка по минутам */}
                    {level.brightness.map((_, i) => (
                        <line key={`grid-${i}`} x1={x(i)} y1={PAD_T} x2={x(i)} y2={BASE}
                            className="stroke-gray-200 dark:stroke-gray-700" strokeWidth={1} opacity={0.5} />
                    ))}
                    <line x1={PAD_L} y1={BASE} x2={W - PAD_R} y2={BASE}
                        className="stroke-gray-300 dark:stroke-gray-600" strokeWidth={1.5} />

                    {/* Подсказка после промаха: где было самое короткое окно */}
                    {reveal && (
                        <>
                            <polygon points={areaPoints(reveal.open, reveal.close)}
                                className="fill-bee" opacity={0.28} />
                            <line x1={x(reveal.open)} y1={PAD_T} x2={x(reveal.open)} y2={BASE}
                                className="stroke-bee" strokeWidth={2} strokeDasharray="5 4" />
                            <line x1={x(reveal.close)} y1={PAD_T} x2={x(reveal.close)} y2={BASE}
                                className="stroke-bee" strokeWidth={2} strokeDasharray="5 4" />
                        </>
                    )}

                    {/* Площадь текущего окна — главная картинка экрана */}
                    {length > 0 && (
                        <polygon points={areaPoints(run.open, run.close)} className={areaClass} opacity={0.42} />
                    )}

                    {/* Кривая яркости */}
                    <polyline points={curve} className="fill-none stroke-brand" strokeWidth={2.5}
                        strokeLinejoin="round" strokeLinecap="round" />
                    {level.brightness.map((v, i) => (
                        <circle key={`node-${i}`} cx={x(i)} cy={y(v)} r={3} className="fill-brand" />
                    ))}

                    {/* Края затвора */}
                    {(['open', 'close'] as const).map((edge) => {
                        const minute = edge === 'open' ? run.open : run.close;
                        return (
                            <g key={edge}>
                                <line x1={x(minute)} y1={PAD_T - 6} x2={x(minute)} y2={BASE + 6}
                                    className="stroke-gray-700 dark:stroke-gray-200" strokeWidth={2.5} />
                                <rect x={x(minute) - 12} y={PAD_T - 18} width={24} height={14} rx={4}
                                    className="fill-gray-700 dark:fill-gray-200" />
                                <text x={x(minute)} y={PAD_T - 7} textAnchor="middle"
                                    className="fill-white dark:fill-gray-900" fontSize={10} fontWeight="700">
                                    {minute}
                                </text>
                            </g>
                        );
                    })}

                    {/* Подписи осей */}
                    {level.brightness.map((_, i) => (
                        <text key={`tick-${i}`} x={x(i)} y={BASE + 18} textAnchor="middle"
                            className="fill-gray-400 dark:fill-gray-500" fontSize={10}>{i}</text>
                    ))}
                    <text x={PAD_L - 8} y={y(maxBright) + 4} textAnchor="end"
                        className="fill-gray-400 dark:fill-gray-500" fontSize={10}>{maxBright}</text>
                    <text x={PAD_L - 8} y={BASE + 4} textAnchor="end"
                        className="fill-gray-400 dark:fill-gray-500" fontSize={10}>0</text>
                    <text x={W - PAD_R} y={H - 4} textAnchor="end"
                        className="fill-gray-400 dark:fill-gray-500" fontSize={10}>минуты</text>
                </svg>
            </div>

            {/* Полоса накопленной экспозиции с целевым диапазоном */}
            <div className="mt-3">
                <div className="flex items-center justify-between text-sm mb-1">
                    <span className="text-gray-600 dark:text-gray-300">Накоплено</span>
                    <span className="font-mono text-gray-900 dark:text-white">
                        {formatUnits(current2)} <span className="text-gray-400 dark:text-gray-500">
                            / {formatUnits(level.lo2)}…{formatUnits(level.hi2)}
                        </span>
                    </span>
                </div>
                <div className="relative h-4 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                    <div className={`absolute inset-y-0 left-0 ${fillClass} transition-all duration-200`}
                        style={{ width: pct(current2) }} />
                    {/* Целевая зона рисуется ПОВЕРХ заливки и обозначена границами:
                        при пересвете заливка накрывает её целиком, и без этого
                        не видно, насколько именно перелетели. */}
                    <div className="absolute inset-y-0 border-x-2 border-feather-shade bg-feather/20"
                        style={{ left: pct(level.lo2), width: `calc(${pct(level.hi2)} - ${pct(level.lo2)})` }} />
                </div>
            </div>

            {/* Края затвора */}
            {!result && (
                <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3">
                    {(['open', 'close'] as const).map((edge) => {
                        const minute = edge === 'open' ? run.open : run.close;
                        const label = edge === 'open' ? 'Открыть' : 'Закрыть';
                        return (
                            <div key={edge} className="p-1.5 sm:p-3 rounded-2xl border-2 border-brand/30 bg-brand/5 flex items-center justify-between">
                                <button
                                    type="button"
                                    aria-label={`${label} затвор раньше`}
                                    onClick={() => nudge(edge, -1)}
                                    className="btn-3d w-11 h-11 shrink-0 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-lg focus-visible:ring-brand-light"
                                >
                                    ◀
                                </button>
                                <div className="text-center">
                                    <div className="text-xs text-gray-500 dark:text-gray-400">{label}</div>
                                    <div className="font-mono text-lg font-bold text-gray-900 dark:text-white">{minute}</div>
                                </div>
                                <button
                                    type="button"
                                    aria-label={`${label} затвор позже`}
                                    onClick={() => nudge(edge, 1)}
                                    className="btn-3d w-11 h-11 shrink-0 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-lg focus-visible:ring-brand-light"
                                >
                                    ▶
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}

            {hint && (
                <div className="mt-3 text-sm text-center text-gray-600 dark:text-gray-300">
                    {hint} <span className="text-gray-400 dark:text-gray-500">Выдержка {length} мин.</span>
                </div>
            )}

            {!result && (
                <button
                    type="button"
                    onClick={takeShot}
                    disabled={length === 0}
                    className="btn-3d mt-3 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 disabled:opacity-40 focus-visible:ring-brand-light"
                >
                    📷 Снять кадр
                </button>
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
                        {fits
                            ? `Кадр в диапазоне: ${formatUnits(current2)} за ${result.length} мин`
                            : over
                                ? `Пересвет: ${formatUnits(current2)} при цели до ${formatUnits(level.hi2)}`
                                : `Недосвет: ${formatUnits(current2)} при цели от ${formatUnits(level.lo2)}`}
                    </div>

                    <div className="text-sm mt-1">
                        {result.stars === 3
                            ? <span className="text-feather-shade dark:text-feather font-bold">🎯 Короче было нельзя — это пар уровня.</span>
                            : fits
                                ? <span className="text-gray-500 dark:text-gray-400">Пар уровня — {level.par} мин. Золотым показано самое короткое окно.</span>
                                : <span className="text-macaw-shade dark:text-macaw">Кадр испорчен, но это поправимо: золотым показано подходящее окно.</span>}
                    </div>

                    {reveal && (
                        <div className="mt-3 text-xs text-gray-500 dark:text-gray-400">
                            Самое короткое окно: с {reveal.open} по {reveal.close} минуту, площадь{' '}
                            {formatUnits(exposure2(level.brightness, reveal.open, reveal.close))}
                            {level.best.length > 1 && ` (таких окон ${level.best.length})`}
                        </div>
                    )}

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {result.stars < 3 && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                Ещё кадр ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий кадр →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К кадрам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ExposureFrameGame;
