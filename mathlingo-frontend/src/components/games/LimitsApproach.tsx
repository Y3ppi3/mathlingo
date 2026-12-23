// src/components/games/LimitsApproach.tsx
//
// R4: игра "Приближение" (первая из новых игр по опросу пользователя —
// пределы/ряды/диф.уравнения/матрицы). Раньше MathLab был плоским
// 60-секундным спринтом с печатью формулы как ответа — неясно, "как
// доиграть до конца", и легко получить "неверно" из-за синтаксиса, а не
// незнания математики. Здесь: фиксированное число раундов с видимым
// прогрессом, ответ — выбор варианта (не ввод), и адаптивная сложность
// по серии верных/неверных ответов, а не глобальный таймер на всю игру.
import { useEffect, useMemo, useRef, useState } from 'react';
import { RulesFooter, RulesHelpButton, RulesModal, RulesResumeButton } from './RulesModal';
import { math } from '../../utils/mathEngine';
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, XAxis, YAxis } from 'recharts';
import Button from '../ui/Button';
import { FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';
import PracticeFeedback from './PracticeFeedback';
import LimitExplorer from '../learning/LimitExplorer';
import { formatTick, spanOf, ticksAround } from '../../games/axisTicks';
import { answer, initialAttempt, OPTION_LOOK_CLASS, optionLook, type AttemptState } from '../../games/practiceAttempt';

export interface LimitTask {
    id: string;
    question: string;
    functionExpression: string;
    approachX: string; // "2" | "infinity" | "-infinity"
    correctAnswer: string;
    options: string[];
    difficulty: number;
    hints: string[];
}

interface LimitsApproachProps {
    difficulty?: number;
    tasksSource: LimitTask[];
    onComplete: (score: number, maxScore: number) => void;
}

const TOTAL_ROUNDS = 8;
const POINTS_PER_ROUND = 10;
const STREAK_TO_LEVEL_UP = 3;
const ZOOM_STEPS = 24;
const ZOOM_STEP_MS = 60;

function evaluateAt(expr: string, x: number): number | null {
    try {
        const result = math.evaluate(expr, { x });
        if (typeof result !== 'number' || !isFinite(result)) return null;
        return result;
    } catch {
        return null;
    }
}

/**
 * Точки графика в окрестности approachX, "сжимающейся" по мере роста
 * zoomStep — так и выглядит визуальное приближение. Для approachX =
 * ±infinity вместо сжатия домена расширяем его (дальше по x = "ближе"
 * к бесконечности), логика та же: чем выше zoomStep, тем нагляднее тренд.
 */
function buildPoints(expr: string, approachX: string, zoomStep: number): { x: number; y: number }[] {
    const points: { x: number; y: number }[] = [];
    const pointsPerSide = 12;

    if (approachX === 'infinity' || approachX === '-infinity') {
        const sign = approachX === 'infinity' ? 1 : -1;
        const reach = 5 + zoomStep * 4; // растёт с каждым шагом "приближения" к бесконечности
        for (let i = 1; i <= pointsPerSide * 2; i++) {
            const x = sign * (reach * i) / (pointsPerSide * 2);
            const y = evaluateAt(expr, x);
            if (y !== null) points.push({ x, y });
        }
        return points;
    }

    const target = parseFloat(approachX);
    const span = Math.max(0.05, 3 / Math.pow(1.35, zoomStep)); // сужается с каждым шагом
    for (let side = -1; side <= 1; side += 2) {
        for (let i = 1; i <= pointsPerSide; i++) {
            const x = target + side * span * (i / pointsPerSide);
            const y = evaluateAt(expr, x);
            if (y !== null) points.push({ x, y });
        }
    }
    return points;
}

const DIFFICULTY_LABEL: Record<number, string> = {
    1: 'Совсем просто', 2: 'Просто', 3: 'Средне', 4: 'Сложно', 5: 'Очень сложно',
};

const LimitsApproach = ({ difficulty = 3, tasksSource, onComplete }: LimitsApproachProps) => {
    const [started, setStarted] = useState(false);
    // Перед раундами — свободное исследование: не оценивается, пропускается одной кнопкой.
    const [exploring, setExploring] = useState(false);
    const [roundIndex, setRoundIndex] = useState(0);
    const [currentTier, setCurrentTier] = useState(difficulty);
    const [streak, setStreak] = useState(0);
    const [score, setScore] = useState(0);
    const [usedTaskIds, setUsedTaskIds] = useState<Set<string>>(new Set());
    const [currentTask, setCurrentTask] = useState<LimitTask | null>(null);
    const [attempt, setAttempt] = useState<AttemptState>(initialAttempt);
    // Вопрос закрыт (верно или после разбора) — дальше только «Дальше».
    const showFeedback = attempt.phase === 'resolved';
    const [zoomStep, setZoomStep] = useState(0);
    // Правила посреди раунда: пока открыты, приближение графика стоит.
    const [showRules, setShowRules] = useState(false);
    const rulesOpenRef = useRef(false);
    rulesOpenRef.current = showRules;
    const zoomTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const totalRounds = Math.min(TOTAL_ROUNDS, tasksSource.length || TOTAL_ROUNDS);
    const maxScore = totalRounds * POINTS_PER_ROUND;

    const pickNextTask = (tier: number, used: Set<string>): LimitTask | null => {
        const pool = tasksSource.filter(t => !used.has(t.id));
        if (pool.length === 0) return null;
        // Ближайшая по сложности к текущему уровню, а не только точное совпадение —
        // иначе на маленьком банке заданий игра могла бы "застрять" без вариантов.
        const sorted = [...pool].sort((a, b) => Math.abs(a.difficulty - tier) - Math.abs(b.difficulty - tier));
        return sorted[0];
    };

    const startRound = (tier: number, used: Set<string>) => {
        const task = pickNextTask(tier, used);
        setCurrentTask(task);
        setAttempt(initialAttempt());
        setZoomStep(0);
    };

    const handleStart = () => {
        setStarted(true);
        setRoundIndex(0);
        setCurrentTier(difficulty);
        setStreak(0);
        setScore(0);
        setUsedTaskIds(new Set());
        startRound(difficulty, new Set());
    };

    // Анимация "приближения" — сжимаем окрестность вокруг approachX по шагам.
    useEffect(() => {
        if (!started || !currentTask || showFeedback) return;
        setZoomStep(0);
        zoomTimerRef.current = setInterval(() => {
            if (rulesOpenRef.current) return;
            setZoomStep(prev => (prev >= ZOOM_STEPS ? prev : prev + 1));
        }, ZOOM_STEP_MS);
        return () => {
            if (zoomTimerRef.current) clearInterval(zoomTimerRef.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentTask, started]);

    const points = useMemo(() => {
        if (!currentTask) return [];
        return buildPoints(currentTask.functionExpression, currentTask.approachX, zoomStep);
    }, [currentTask, zoomStep]);

    const handleAnswer = (option: string) => {
        if (showFeedback || !currentTask) return;
        const step = answer(attempt, option, currentTask.correctAnswer);
        if (step.state === attempt) return;
        if (step.state.phase === 'resolved' && zoomTimerRef.current) clearInterval(zoomTimerRef.current);
        setAttempt(step.state);
        if (step.points) setScore(s => s + step.points);
        if (step.streak === 'grow') {
            setStreak(s => {
                const next = s + 1;
                if (next >= STREAK_TO_LEVEL_UP) {
                    setCurrentTier(t => Math.min(5, t + 1));
                    return 0;
                }
                return next;
            });
        } else if (step.streak === 'reset') {
            setStreak(0);
            setCurrentTier(t => Math.max(1, t - 1));
        }
    };

    const handleNext = () => {
        const nextUsed = new Set(usedTaskIds);
        if (currentTask) nextUsed.add(currentTask.id);
        setUsedTaskIds(nextUsed);

        const nextIndex = roundIndex + 1;
        if (nextIndex >= totalRounds) {
            onComplete(score, maxScore);
            return;
        }
        setRoundIndex(nextIndex);
        startRound(currentTier, nextUsed);
    };

    // Правила — одни и те же на стартовом экране и в окне «?» посреди раунда.
    const rulesText = (
        <>
            <p className="text-sm text-gray-500 dark:text-slate-400 mb-6 transition-colors">
                График приближается к точке — смотрите, к чему стремится функция,
                и выбирайте предел. {totalRounds} раундов, сложность подстраивается под вас.
            </p>
            <div className="mb-5 text-left">
                <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">С чего начать</p>
                <FirstMoveSteps gameId="limits-approach" />
                <TeachesNote gameId="limits-approach" />
            </div>
        </>
    );

    if (!started && exploring) {
        return (
            <div className="h-full overflow-y-auto overscroll-contain bg-white dark:bg-gray-900 transition-colors p-4">
                <LimitExplorer onDone={handleStart} doneLabel="К раундам →" skipLabel="Пропустить и перейти к раундам" />
            </div>
        );
    }

    if (!started) {
        // Стартовый экран с правилами: на невысоком экране он длиннее поля игры
        // (контейнер GamePage без прокрутки) — прокручивается сам.
        return (
            <div className="h-full flex overflow-y-auto overscroll-contain bg-white dark:bg-gray-900 transition-colors p-4">
                <div className="m-auto max-w-sm w-full text-center">
                    <div className="brand-icon-badge w-16 h-16 mb-5 mx-auto">
                        <span className="text-3xl text-white font-serif leading-none">lim</span>
                    </div>
                    <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2 transition-colors">Приближение</h2>
                    {rulesText}
                    <IntroActions className="-bottom-4 bg-white dark:bg-gray-900">
                        <Button onClick={() => setExploring(true)} fullWidth>Начать</Button>
                    </IntroActions>
                </div>
            </div>
        );
    }

    if (!currentTask) {
        return (
            <div className="h-full flex items-center justify-center text-sm text-gray-400 dark:text-slate-500 px-4 text-center">
                Заданий для этой сложности не нашлось — попробуйте позже.
            </div>
        );
    }

    const zoomProgress = zoomStep / ZOOM_STEPS;
    const isInfinite = currentTask.approachX === 'infinity' || currentTask.approachX === '-infinity';
    const approachLabel = currentTask.approachX === 'infinity' ? '+∞'
        : currentTask.approachX === '-infinity' ? '-∞'
        : currentTask.approachX;

    return (
        <div className="h-full flex flex-col bg-white dark:bg-gray-900 transition-colors">
            {/* Прогресс раунда */}
            <div className="flex-shrink-0 flex items-center justify-between px-4 py-2 text-xs text-gray-400 dark:text-slate-500 transition-colors">
                <span>Раунд {roundIndex + 1} из {totalRounds}</span>
                <span className="flex items-center gap-1">
                    {streak > 0 && <span title="Серия верных ответов">🔥 {streak}</span>}
                    <span className="text-brand dark:text-brand-light font-bold">{DIFFICULTY_LABEL[currentTier]}</span>
                    <RulesHelpButton onClick={() => setShowRules(true)} className="ml-2" />
                </span>
            </div>
            {showRules && (
                <RulesModal onClose={() => setShowRules(false)}>
                    <h3 className="mb-3 text-lg font-extrabold text-gray-900 dark:text-white">Приближение</h3>
                    {rulesText}
                    <RulesFooter>
                        <RulesResumeButton onClick={() => setShowRules(false)} />
                    </RulesFooter>
                </RulesModal>
            )}
            <div className="flex-shrink-0 h-1.5 bg-gray-100 dark:bg-slate-800 mx-4 rounded-full overflow-hidden">
                <div
                    className="h-full brand-gradient rounded-full transition-all duration-500"
                    style={{ width: `${((roundIndex + (showFeedback ? 1 : 0)) / totalRounds) * 100}%` }}
                />
            </div>

            {/* Вопрос */}
            <div className="flex-shrink-0 px-4 pt-3 text-center">
                <p className="text-sm text-gray-500 dark:text-slate-400 mb-1 transition-colors">
                    f(x) = {currentTask.functionExpression}, &nbsp; x → {approachLabel}
                </p>
                <h3 className="text-base font-semibold text-gray-900 dark:text-white transition-colors">
                    {currentTask.question}
                </h3>
            </div>

            {/* Граф приближения */}
            <div className="flex-1 min-h-0 px-2">
                <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart margin={{ top: 18, right: 20, bottom: 10, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                        <XAxis dataKey="x" type="number" domain={['dataMin', 'dataMax']} tick={{ fontSize: 11 }}
                            ticks={isInfinite ? undefined : ticksAround(points.map((p) => p.x), parseFloat(currentTask.approachX))}
                            tickFormatter={(v: number) => formatTick(v, spanOf(points.map((p) => p.x)))} />
                        <YAxis dataKey="y" type="number" tick={{ fontSize: 11 }}
                            tickFormatter={(v: number) => formatTick(v, spanOf(points.map((p) => p.y)))} />
                        {!isInfinite && (
                            <ReferenceLine
                                x={parseFloat(currentTask.approachX)}
                                stroke="#818CF8"
                                strokeDasharray="4 4"
                                label={{ value: `x=${approachLabel}`, position: 'top', fontSize: 11, fill: '#818CF8' }}
                            />
                        )}
                        <Scatter data={points} fill="#6366F1" />
                    </ScatterChart>
                </ResponsiveContainer>
                {!showFeedback && (
                    <p className="text-center text-xs text-gray-400 dark:text-slate-500 -mt-2 transition-colors">
                        {zoomProgress < 1 ? 'Приближаемся…' : 'Куда стремится график?'}
                    </p>
                )}
            </div>

            {/* Варианты ответа */}
            <div className="flex-shrink-0 p-4 grid grid-cols-2 gap-2">
                {currentTask.options.map(option => {
                    const look = optionLook(attempt, option, currentTask.correctAnswer);
                    return (
                        <button
                            key={option}
                            type="button"
                            disabled={look !== 'idle'}
                            aria-pressed={attempt.selected === option}
                            onClick={() => handleAnswer(option)}
                            style={{ padding: '0.75rem' }}
                            className={`border-2 rounded-2xl text-sm font-bold transition-colors ${OPTION_LOOK_CLASS[look]}`}
                        >
                            {option}
                        </button>
                    );
                })}
            </div>

            <PracticeFeedback attempt={attempt} hints={currentTask.hints} kind="limits" correctAnswer={currentTask.correctAnswer} />

            {showFeedback && (
                <div className="flex-shrink-0 px-4 pb-4">
                    <Button onClick={handleNext} fullWidth>
                        {roundIndex + 1 >= totalRounds ? 'Завершить' : 'Дальше'}
                    </Button>
                </div>
            )}
        </div>
    );
};

export default LimitsApproach;
