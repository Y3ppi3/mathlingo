// src/components/games/EigenArrowGame.tsx
//
// UI игры «Стрелка Судьбы» (Фаза 4), механика «Прицел судьбы». Один уровень:
// игрок сначала ЦЕЛИТСЯ призраком-пунктиром — предсказывает, куда укажет
// стрелка после многократного умножения на матрицу A, — затем запускает
// степенную итерацию и «подсматривает» тиками, пока не защёлкнет результат.
//
// Крючок — гольф прогноза: точный прицел + меньше подсмотренных тиков = больше
// звёзд. «Сок»: призрак зеленеет при точном прицеле, стрелка защёлкивается на
// судьбе, судьба раскрывается золотой линией, празднование относительно пара и
// личного рекорда. Вводный экран «как играть» — сразу (не голая механика).
//
// Вся математика — в чистом движке src/games/eigenArrow. Компонент не ходит в
// API сам: телеметрию/прогресс дёргает страница через onTick/onComplete.
import { useMemo, useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import { useBoardReady, useTrialPause } from '../../hooks/useBoardReady';
import { type Mat2, type Vec2, lineAngleDeg as lineAngle, vecFromAngle } from '../../games/eigenArrow/vector';
import { iterate, stepChangeDeg } from '../../games/eigenArrow/engine';
import { TRIAL_LEVEL_ID } from '../../games/eigenArrow/trial';
import { eigenArrowSession } from '../../games/eigenArrow/session';
import EigenArrowTrial from './EigenArrowTrial';
import {
    analyzeMatrix, predictionErrorDeg, starsForPrediction,
} from '../../games/eigenArrow/solver';
import { CX, CY, R, angleFromClick, arrowHead, point } from './eigenDial';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';

export interface EigenArrowLevelProp {
    level_id: string;
    title: string;
    matrix: number[][]; // 2×2
    start: number[];    // стартовая стрелка
    par: number;        // опорное число тиков до защёлки
}

interface EigenArrowGameProps {
    /** Игрок впервые на обычном поле (после примера или сразу, если его нет). */
    onBoardReady?: () => void;
    level: EigenArrowLevelProp;
    bestStars?: number;
    bestMetric?: number | null; // прошлый рекорд по числу тиков
    hasNextLevel?: boolean;
    onTick?: () => void;
    onComplete?: (result: { ticks: number; stars: 1 | 2 | 3; errorDeg: number; timeMs: number }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Показываем вводный экран один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

const MAX_TICKS = 40;
const TOL_DEG = 3;      // «защёлкнулось», если поворот за тик не больше
const ACCURATE_DEG = 5; // точный прицел (3★)

const EigenArrowGame = ({
    onBoardReady, level, bestMetric, hasNextLevel, onTick, onComplete, onExit, onNextLevel,
}: EigenArrowGameProps) => {
    const A = useMemo(() => level.matrix as unknown as Mat2, [level.matrix]);
    const start = useMemo(() => level.start as unknown as Vec2, [level.start]);
    const info = useMemo(() => analyzeMatrix(A), [A]);
    // Полная траектория до MAX_TICKS считается один раз — тики просто листают её.
    const path = useMemo(() => iterate(A, start, MAX_TICKS), [A, start]);

    const trueAngle = info ? lineAngle(info.dominantVector) : 0;
    const startAngle = lineAngle(path[0]);

    const [phase, setPhase] = useState<'aim' | 'running' | 'done'>('aim');
    const [guessDeg, setGuessDeg] = useState<number>(() => Math.round(startAngle));
    const [tickIndex, setTickIndex] = useState(0);
    const [result, setResult] = useState<{ ticks: number; stars: 1 | 2 | 3; errorDeg: number } | null>(null);

    const [showIntro, setShowIntro] = useState(!introSeenThisSession);

    // Пробное умножение — только перед первым уровнем и один раз за сессию.
    const isTrialLevel = level.level_id === TRIAL_LEVEL_ID;
    const [showTrial, setShowTrial] = useState(isTrialLevel && !eigenArrowSession.trialSeen);
    useBoardReady(!showTrial, onBoardReady);
    const startRef = useRef<number>(Date.now());
    useTrialPause(showTrial && !showIntro, startRef); // часы стоят, только пока пример на экране

    const curVec = path[Math.min(tickIndex, MAX_TICKS)];
    const curAngle = lineAngle(curVec);
    const stepChange = stepChangeDeg(A, curVec);
    const converged = tickIndex > 0 && stepChange <= TOL_DEG;

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startRef.current = Date.now();
    };

    const closeTrial = () => {
        eigenArrowSession.trialSeen = true;
        setShowTrial(false);
    };

    const openTrial = () => {
        setShowIntro(false);
        setShowTrial(true);
    };

    const launch = () => {
        if (phase !== 'aim') return;
        setPhase('running'); // прицел заморожен: слайдер больше не активен
    };

    const tick = () => {
        if (phase !== 'running' || tickIndex >= MAX_TICKS) return;
        setTickIndex((t) => t + 1);
        onTick?.();
    };

    const lock = () => {
        if (phase !== 'running') return;
        const errorDeg = info ? predictionErrorDeg(A, vecFromAngle(guessDeg)) : 90;
        const stars = starsForPrediction(errorDeg, tickIndex, level.par);
        setResult({ ticks: tickIndex, stars, errorDeg });
        setPhase('done');
        onComplete?.({ ticks: tickIndex, stars, errorDeg, timeMs: Date.now() - startRef.current });
    };

    const restart = () => {
        setPhase('aim');
        setGuessDeg(Math.round(startAngle));
        setTickIndex(0);
        setResult(null);
        startRef.current = Date.now();
    };

    // Клик по циферблату — тоже способ прицелиться (в фазе aim).
    const aimByClick = (e: React.MouseEvent<SVGSVGElement>) => {
        if (phase !== 'aim') return;
        const rect = e.currentTarget.getBoundingClientRect();
        setGuessDeg(Math.round(angleFromClick(e.clientX, e.clientY, rect)));
    };

    const accurate = result && result.errorDeg <= ACCURATE_DEG;
    const beatPar = result && result.stars === 3;
    const newRecord = result && (bestMetric == null || result.ticks < bestMetric);

    const [gx1, gy1] = point(guessDeg, R);
    const [gx2, gy2] = point(guessDeg, -R);
    const guessColor = result ? (accurate ? '#58CC02' : '#FF9600') : '#94a3b8';

    const hint = (() => {
        if (phase === 'aim') return 'Покрути пунктир туда, куда, по-твоему, укажет судьба. Готов — «Запустить».';
        if (phase === 'running') {
            return converged
                ? `Выполнено шагов: ${tickIndex}. Следующий шаг почти не повернёт стрелку (${stepChange.toFixed(1)}°) — похоже, защёлкнулось. Жми «Готово» — или подсмотри ещё тик.`
                : `Выполнено шагов: ${tickIndex}. Следующий шаг повернёт стрелку на ${stepChange.toFixed(1)}°.`;
        }
        return 'Готово!';
    })();

    if (showTrial && !showIntro) {
        return <EigenArrowTrial onDone={closeTrial} onSkip={closeTrial} />;
    }

    return (
        <div className="max-w-xl mx-auto">
            {/* Вводный экран «как играть» */}
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Как играть</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">🧭 Идея:</span> если вектор снова и снова умножать на матрицу A, его направление сходится к одной линии — «стрелке судьбы» (главному собственному вектору).</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🎯 Цель:</span> предскажи эту линию заранее — покрути пунктирный прицел.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🕹 Ход игры:</span></p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li><b>Прицелься</b> пунктиром (слайдер или клик по кругу)</li>
                            <li><b>Запусти</b> — прицел замрёт</li>
                            <li><b>Тик</b> за тиком подсматривай, как стрелка крутится к судьбе</li>
                            <li><b>Готово</b> — защёлкни, когда уверен</li>
                        </ul>
                        <p><span className="font-medium text-gray-900 dark:text-white">🏁 Гольф:</span> точный прицел + меньше подсмотренных тиков = больше звёзд. Уверен в прогнозе — защёлкивай раньше.</p>
                    </div>
                    {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                    <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                        <FirstMoveSteps gameId="eigen_arrow" />
                    </div>

                    <TeachesNote gameId="eigen_arrow" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            {showTrial ? 'Понятно, к пробному умножению' : 'Понятно, поехали'}
                        </button>
                        {isTrialLevel && !showTrial && (
                            <button
                                type="button"
                                onClick={() => { introSeenThisSession = true; openTrial(); }}
                                data-testid="eigen-trial-replay"
                                className="mt-2 w-full h-11 rounded-2xl text-sm font-bold text-brand dark:text-brand-light hover:bg-brand/10 transition-colors"
                            >
                                Пройти пробное умножение ещё раз
                            </button>
                        )}
                    </RulesFooter>
                </RulesModal>
            )}

            {/* Верхняя панель */}
            <div className="flex items-center justify-between mb-3">
                <button
                    type="button"
                    onClick={() => onExit?.(!!result)}
                    className="shrink-0 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                >
                    ← К уровням
                </button>
                <div className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 flex items-center justify-end gap-1.5 sm:gap-2">
                    <span>Шагов выполнено: <span className="font-semibold text-gray-900 dark:text-white" data-testid="eigen-ticks">{tickIndex}</span></span>
                    <span>·</span>
                    <span>пар {level.par}</span>
                    {typeof bestMetric === 'number' && (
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

            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">{level.title}</h2>

            {/* Цель (всегда на виду) + матрица A */}
            <div className="mb-3 flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700">
                <span className="text-sm text-gray-600 dark:text-gray-300">
                    🎯 Предскажи «стрелку судьбы». Точнее и с меньшим числом тиков = больше звёзд.
                </span>
                <div className="shrink-0 font-mono text-xs text-gray-500 dark:text-gray-400 leading-tight" aria-label="Матрица A">
                    <div>A = [{level.matrix[0][0]} {level.matrix[0][1]}]</div>
                    <div className="pl-[1.7rem]">[{level.matrix[1][0]} {level.matrix[1][1]}]</div>
                </div>
            </div>

            {/* Циферблат */}
            <div className="p-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 flex justify-center">
                <svg
                    viewBox="0 0 300 300"
                    className={`w-full max-w-[230px] sm:max-w-[320px] ${phase === 'aim' ? 'cursor-crosshair' : ''}`}
                    onClick={aimByClick}
                >
                    {/* Обод и оси */}
                    <circle cx={CX} cy={CY} r={R} className="fill-none stroke-gray-200 dark:stroke-gray-700" strokeWidth={2} />
                    <line x1={CX - R} y1={CY} x2={CX + R} y2={CY} className="stroke-gray-100 dark:stroke-gray-800" strokeWidth={1} />
                    <line x1={CX} y1={CY - R} x2={CX} y2={CY + R} className="stroke-gray-100 dark:stroke-gray-800" strokeWidth={1} />

                    {/* Истинная судьба — раскрывается золотой линией после защёлки */}
                    {result && (
                        <line
                            x1={point(trueAngle, R)[0]} y1={point(trueAngle, R)[1]}
                            x2={point(trueAngle, -R)[0]} y2={point(trueAngle, -R)[1]}
                            stroke="#FFC800" strokeWidth={3} strokeLinecap="round" opacity={0.9}
                        />
                    )}

                    {/* Призрак-прицел (пунктир) */}
                    <line
                        x1={gx1} y1={gy1} x2={gx2} y2={gy2}
                        stroke={guessColor} strokeWidth={2.5} strokeDasharray="7 6" strokeLinecap="round"
                    />

                    {/* Текущая стрелка */}
                    {phase !== 'aim' && (
                        <>
                            <line
                                x1={CX} y1={CY} x2={point(curAngle, R - 6)[0]} y2={point(curAngle, R - 6)[1]}
                                stroke={converged || result ? '#58CC02' : '#6366F1'} strokeWidth={4} strokeLinecap="round"
                                style={{ transition: 'all 220ms ease' }}
                            />
                            <polygon
                                points={arrowHead(curAngle)}
                                fill={converged || result ? '#58CC02' : '#6366F1'}
                                style={{ transition: 'all 220ms ease' }}
                            />
                        </>
                    )}
                    <circle cx={CX} cy={CY} r={5} className="fill-gray-400 dark:fill-gray-500" />
                </svg>
            </div>

            {/* Строка состояния / подсказка */}
            {phase !== 'done' && (
                <div className="mt-3 text-sm text-center min-h-[1.25rem]">
                    {converged
                        ? <span className="text-feather-shade dark:text-feather font-bold">✓ Стрелка защёлкнулась — {hint}</span>
                        : <span className="text-gray-600 dark:text-gray-300" data-testid="eigen-hint">{hint}</span>}
                </div>
            )}

            {/* Фаза прицела: слайдер */}
            {phase === 'aim' && (
                <div className="mt-3 p-3 rounded-2xl border-2 border-brand/30 bg-brand/5">
                    <div className="flex items-center justify-between text-sm text-gray-600 dark:text-gray-300 sm:mb-1">
                        <span>Прицел</span>
                        <span className="font-mono text-gray-900 dark:text-white">{guessDeg}°</span>
                    </div>
                    <input
                        type="range" min={0} max={179} value={guessDeg}
                        onChange={(e) => setGuessDeg(Number(e.target.value))}
                        aria-label="Угол прицела"
                        className="w-full h-11 sm:h-auto accent-brand"
                    />
                    <button
                        type="button"
                        onClick={launch}
                        className="btn-3d mt-1 sm:mt-3 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                    >
                        Запустить судьбу →
                    </button>
                </div>
            )}

            {/* Фаза подсматривания: тик / готово */}
            {phase === 'running' && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                        type="button"
                        onClick={tick}
                        disabled={tickIndex >= MAX_TICKS}
                        className="btn-3d h-11 text-sm bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light hover:border-brand disabled:opacity-40 focus-visible:ring-brand-light"
                    >
                        ⏭ Тик (подсмотреть)
                    </button>
                    <button
                        type="button"
                        onClick={lock}
                        className={`btn-3d h-11 text-sm text-white ${
                            converged ? 'bg-feather hover:brightness-105 border-feather-shade focus-visible:ring-feather-light' : 'bg-brand hover:bg-brand-dark border-brand-deep focus-visible:ring-brand-light'
                        }`}
                    >
                        ✓ Готово — защёлкнуть
                    </button>
                </div>
            )}

            {/* Проводка появляется только после интро: пока правила на экране,
                вести за руку не по чему. Стоит под действиями, чтобы не уводить их с экрана. */}
            {!showIntro && <div className="mt-3"><FirstMoveHint gameId="eigen_arrow" /></div>}

            {/* Экран результата */}
            {result && (
                <div className="mt-6 p-6 rounded-3xl border-2 border-feather/40 bg-feather/5 text-center animate-pop-in">
                    <div className="text-3xl mb-2 text-bee">{'★'.repeat(result.stars)}{'☆'.repeat(3 - result.stars)}</div>
                    <div className="font-extrabold text-gray-900 dark:text-white">
                        Ошибка прицела: {result.errorDeg.toFixed(1)}°
                    </div>
                    <div className="text-sm mt-1">
                        {beatPar
                            ? <span className="text-feather-shade dark:text-feather font-bold">🎯 В точку — и уложился в пар!</span>
                            : newRecord
                                ? <span className="text-feather-shade dark:text-feather font-bold">🏆 Новый личный рекорд!</span>
                                : <span className="text-gray-500 dark:text-gray-400">Пар уровня: {level.par} тиков{typeof bestMetric === 'number' ? ` · рекорд: ${bestMetric}` : ''}</span>}
                    </div>

                    <div className="mt-3 text-xs text-gray-500 dark:text-gray-400 space-x-3">
                        <span>Прогноз: {guessDeg}°</span>
                        <span>Судьба: {trueAngle.toFixed(0)}°</span>
                        <span>Подсмотрено тиков: {result.ticks}</span>
                    </div>
                    {info && (
                        <div className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                            Главное собственное значение λ ≈ {info.dominantValue.toFixed(2)}
                        </div>
                    )}

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {!beatPar && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                Ещё точнее? ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий уровень →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К уровням
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default EigenArrowGame;
