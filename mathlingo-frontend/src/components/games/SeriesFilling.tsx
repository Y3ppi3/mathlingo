// src/components/games/SeriesFilling.tsx
//
// R4: игра "Наполнение" (вторая из новых игр — Ряды). Частичные суммы
// ряда показываются как уровень жидкости в сосуде: растёт с каждым
// добавленным членом. Если ряд сходится — уровень замедляется и
// устаканивается ниже края; если расходится — уровень доходит до края
// и "переливается". Тот же принцип, что в LimitsApproach: визуальное
// поведение вместо печати формулы, MC-ответ, фиксированные раунды с
// видимым прогрессом, адаптивная сложность по серии.
import { useEffect, useMemo, useRef, useState } from 'react';
import { RulesFooter, RulesHelpButton, RulesModal, RulesResumeButton } from './RulesModal';
import { math } from '../../utils/mathEngine';
import Button from '../ui/Button';
import { FirstMoveSteps, TeachesNote } from './GameGuideParts';
import PracticeFeedback from './PracticeFeedback';
import { seriesAnswerValue } from '../../games/seriesAnswer';
import { answer, initialAttempt, OPTION_LOOK_CLASS, optionLook, type AttemptState } from '../../games/practiceAttempt';

export interface SeriesTask {
    id: string;
    question: string;
    termExpression: string; // формула a(n), переменная n (не x)
    correctAnswer: string;
    options: string[];
    difficulty: number;
    hints: string[];
}

interface SeriesFillingProps {
    difficulty?: number;
    tasksSource: SeriesTask[];
    onComplete: (score: number, maxScore: number) => void;
}

const TOTAL_ROUNDS = 8;
const POINTS_PER_ROUND = 10;
const STREAK_TO_LEVEL_UP = 3;
const TERMS_TO_SHOW = 8;
const TERM_REVEAL_MS = 450;

function evaluateTerm(expr: string, n: number): number | null {
    try {
        const result = math.evaluate(expr, { n });
        if (typeof result !== 'number' || !isFinite(result)) return null;
        return result;
    } catch {
        return null;
    }
}

function buildPartialSums(expr: string, count: number): number[] {
    const sums: number[] = [];
    let running = 0;
    for (let n = 1; n <= count; n++) {
        const term = evaluateTerm(expr, n);
        running += term ?? 0;
        sums.push(running);
    }
    return sums;
}

const DIFFICULTY_LABEL: Record<number, string> = {
    1: 'Совсем просто', 2: 'Просто', 3: 'Средне', 4: 'Сложно', 5: 'Очень сложно',
};

const SeriesFilling = ({ difficulty = 3, tasksSource, onComplete }: SeriesFillingProps) => {
    const [started, setStarted] = useState(false);
    const [roundIndex, setRoundIndex] = useState(0);
    const [currentTier, setCurrentTier] = useState(difficulty);
    const [streak, setStreak] = useState(0);
    const [score, setScore] = useState(0);
    // Правила посреди раунда: пока открыты, раунд стоит (окно поверх поля).
    const [showRules, setShowRules] = useState(false);
    const rulesOpenRef = useRef(false);
    rulesOpenRef.current = showRules;
    const [usedTaskIds, setUsedTaskIds] = useState<Set<string>>(new Set());
    const [currentTask, setCurrentTask] = useState<SeriesTask | null>(null);
    const [visibleTerms, setVisibleTerms] = useState(0);
    const [attempt, setAttempt] = useState<AttemptState>(initialAttempt);
    const showFeedback = attempt.phase === 'resolved';
    const revealTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const totalRounds = Math.min(TOTAL_ROUNDS, tasksSource.length || TOTAL_ROUNDS);
    const maxScore = totalRounds * POINTS_PER_ROUND;

    const pickNextTask = (tier: number, used: Set<string>): SeriesTask | null => {
        const pool = tasksSource.filter(t => !used.has(t.id));
        if (pool.length === 0) return null;
        const sorted = [...pool].sort((a, b) => Math.abs(a.difficulty - tier) - Math.abs(b.difficulty - tier));
        return sorted[0];
    };

    const startRound = (tier: number, used: Set<string>) => {
        const task = pickNextTask(tier, used);
        setCurrentTask(task);
        setAttempt(initialAttempt());
        setVisibleTerms(0);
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

    // Раскрываем члены ряда по одному — так видно, КАК уровень растёт/замедляется.
    useEffect(() => {
        if (!started || !currentTask || showFeedback) return;
        setVisibleTerms(0);
        revealTimerRef.current = setInterval(() => {
            if (rulesOpenRef.current) return;
            setVisibleTerms(prev => (prev >= TERMS_TO_SHOW ? prev : prev + 1));
        }, TERM_REVEAL_MS);
        return () => {
            if (revealTimerRef.current) clearInterval(revealTimerRef.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentTask, started]);

    const partialSums = useMemo(() => {
        if (!currentTask) return [];
        return buildPartialSums(currentTask.termExpression, TERMS_TO_SHOW);
    }, [currentTask]);

    // Масштаб сосуда: для сходящегося ряда — с запасом над предполагаемым
    // пределом (видно, что уровень устаканивается НИЖЕ края); для
    // расходящегося/неопределённого ответа — по факту роста самих сумм
    // (тогда уровень естественно доходит до края = "переливается").
    const scale = useMemo(() => {
        if (!currentTask) return 1;
        // «π²/6», «ln 2», «0.5»: значение ответа, а не parseFloat — тот видел в
        // «π²/6» NaN, и сосуд сходящегося ряда рисовался «переливающимся».
        const parsedAnswer = seriesAnswerValue(currentTask.correctAnswer) ?? NaN;
        if (!isNaN(parsedAnswer) && isFinite(parsedAnswer) && parsedAnswer !== 0) {
            return Math.max(Math.abs(parsedAnswer) * 1.6, 0.1);
        }
        const maxSum = Math.max(...partialSums.map(s => Math.abs(s)), 0.1);
        return maxSum;
    }, [currentTask, partialSums]);

    const currentSum = partialSums[visibleTerms - 1] ?? 0;
    const fillRatio = Math.min(Math.abs(currentSum) / scale, 1);
    const isOverflowing = Math.abs(currentSum) >= scale * 0.98;

    const handleAnswer = (option: string) => {
        if (showFeedback || !currentTask) return;
        if (revealTimerRef.current) clearInterval(revealTimerRef.current);
        setVisibleTerms(TERMS_TO_SHOW);

        const step = answer(attempt, option, currentTask.correctAnswer);
        if (step.state === attempt) return;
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
                Смотрите, как растёт сумма ряда — уровень в сосуде. Устаканивается
                ниже края — ряд сходится; доходит до края — расходится.
                {' '}{totalRounds} раундов, сложность подстраивается под вас.
            </p>
            <div className="mb-5 text-left">
                <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">С чего начать</p>
                <FirstMoveSteps gameId="series-filling" />
                <TeachesNote gameId="series-filling" />
            </div>
        </>
    );

    if (!started) {
        // Стартовый экран с правилами: на невысоком экране он длиннее поля игры
        // (контейнер GamePage без прокрутки) — прокручивается сам.
        return (
            <div className="h-full flex overflow-y-auto overscroll-contain bg-white dark:bg-gray-900 transition-colors p-4">
                <div className="m-auto max-w-sm w-full text-center">
                    <div className="brand-icon-badge w-16 h-16 mb-5 mx-auto">
                        <span className="text-3xl text-white font-serif leading-none">Σ</span>
                    </div>
                    <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2 transition-colors">Наполнение</h2>
                    {rulesText}
                    <Button onClick={handleStart} fullWidth>Начать</Button>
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
                    <h3 className="mb-3 text-lg font-extrabold text-gray-900 dark:text-white">Наполнение</h3>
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
                    Σ a(n), &nbsp; a(n) = {currentTask.termExpression}
                </p>
                <h3 className="text-base font-semibold text-gray-900 dark:text-white transition-colors">
                    {currentTask.question}
                </h3>
            </div>

            {/* Сосуд */}
            <div className="flex-1 min-h-0 flex items-center justify-center gap-6 px-4">
                <div className="relative w-24 h-full max-h-56 border-2 border-gray-300 dark:border-slate-600 rounded-b-2xl rounded-t-md overflow-hidden bg-gray-50 dark:bg-slate-800/50">
                    <div
                        className={`absolute bottom-0 left-0 right-0 transition-all duration-300 ${
                            isOverflowing
                                ? 'bg-gradient-to-t from-cardinal to-fox'
                                : 'bg-gradient-to-t from-brand to-brand-accent'
                        }`}
                        style={{ height: `${fillRatio * 100}%` }}
                    />
                    {!isOverflowing && (
                        <div
                            className="absolute left-0 right-0 border-t-2 border-dashed border-brand/40 dark:border-brand-light/60"
                            style={{ bottom: `${Math.min(1 / 1.6, 1) * 100}%` }}
                        />
                    )}
                </div>
                <div className="text-sm text-gray-500 dark:text-slate-400 transition-colors">
                    <p className="font-mono text-gray-900 dark:text-white text-base mb-1">
                        S{visibleTerms || 1} = {currentSum.toFixed(3)}
                    </p>
                    {isOverflowing && visibleTerms >= TERMS_TO_SHOW && (
                        <p className="text-cardinal dark:text-cardinal text-xs font-bold">переливается…</p>
                    )}
                    {!isOverflowing && visibleTerms < TERMS_TO_SHOW && (
                        <p className="text-xs">добавляем члены…</p>
                    )}
                    {!isOverflowing && visibleTerms >= TERMS_TO_SHOW && (
                        <p className="text-xs">к чему стремится сумма?</p>
                    )}
                </div>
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

            <PracticeFeedback attempt={attempt} hints={currentTask.hints} kind="series" correctAnswer={currentTask.correctAnswer} />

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

export default SeriesFilling;
