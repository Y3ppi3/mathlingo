// src/components/games/SlopeField.tsx
//
// R4: игра "Наклон" — дифференциальные уравнения первого порядка
// dy/dx = f(x,y). Сначала ученик сам прокладывает два шага из точки старта:
// подставляет точку в уравнение и выбирает наклон отрезка (games/slopeSteps).
// Потом выбирает кривую, наклон которой всюду совпадает с полем, —
// аналитически уравнение решать не нужно. Ломаная для выбора не критерий: при
// крупном шаге она отходит от решения. Очки, как и прежде, только за кривую.
import { useMemo, useState } from 'react';
import { RulesFooter, RulesHelpButton, RulesModal, RulesResumeButton } from './RulesModal';
import { math } from '../../utils/mathEngine';
import Button from '../ui/Button';
import { FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';
import PracticeFeedback from './PracticeFeedback';
import MathExpr from './MathExpr';
import { formatSlope, slopeAt, slopeChoices, slopeMismatch, stepFrom, viewBounds, STEP, STEPS, type Point } from '../../games/slopeSteps';
import { answer, initialAttempt, OPTION_LOOK_CLASS, optionLook, type AttemptState } from '../../games/practiceAttempt';

export interface SlopeFieldTask {
    id: string;
    question: string;
    fieldExpression: string; // f(x,y) в dy/dx = f(x,y)
    startPoint: [number, number];
    correctAnswer: string;
    options: string[]; // явные формулы y(x) кандидатных кривых
    difficulty: number;
    hints: string[];
}

interface SlopeFieldProps {
    difficulty?: number;
    tasksSource: SlopeFieldTask[];
    onComplete: (score: number, maxScore: number) => void;
}

const TOTAL_ROUNDS = 8;
const POINTS_PER_ROUND = 10;
const STREAK_TO_LEVEL_UP = 3;
const GRID_N = 9;
const VIEW_SIZE = 300;
const CURVE_SAMPLES = 60;

const OPTION_COLORS = ['#6366F1', '#10B981', '#F59E0B', '#F43F5E', '#0EA5E9'];
const OPTION_LETTERS = ['А', 'Б', 'В', 'Г', 'Д'];

const DIFFICULTY_LABEL: Record<number, string> = {
    1: 'Совсем просто', 2: 'Просто', 3: 'Средне', 4: 'Сложно', 5: 'Очень сложно',
};

function safeEvaluate(expr: string, scope: Record<string, number>): number | null {
    try {
        const result = math.evaluate(expr, scope);
        if (typeof result !== 'number' || !isFinite(result)) return null;
        return result;
    } catch {
        return null;
    }
}

interface Bounds { xMin: number; xMax: number; yMin: number; yMax: number; }

// Область — фиксированный квадрат вокруг точки старта: пиксель-на-единицу
// одинаков по X и Y (иначе штрихи поля направлений визуально искажались бы
// и не отражали реальный угол наклона).
function toPx(x: number, b: Bounds): number {
    return ((x - b.xMin) / (b.xMax - b.xMin)) * VIEW_SIZE;
}
function toPy(y: number, b: Bounds): number {
    return VIEW_SIZE - ((y - b.yMin) / (b.yMax - b.yMin)) * VIEW_SIZE;
}

function buildTicks(fieldExpression: string, b: Bounds) {
    const ticks: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const dataHalfLen = (b.xMax - b.xMin) / (GRID_N * 2.6);
    for (let i = 0; i < GRID_N; i++) {
        const x = b.xMin + ((i + 0.5) / GRID_N) * (b.xMax - b.xMin);
        for (let j = 0; j < GRID_N; j++) {
            const y = b.yMin + ((j + 0.5) / GRID_N) * (b.yMax - b.yMin);
            const slope = safeEvaluate(fieldExpression, { x, y });
            if (slope === null) continue;
            const norm = Math.sqrt(1 + slope * slope);
            const dx = dataHalfLen / norm;
            const dy = (slope * dataHalfLen) / norm;
            ticks.push({
                x1: toPx(x - dx, b), y1: toPy(y - dy, b),
                x2: toPx(x + dx, b), y2: toPy(y + dy, b),
            });
        }
    }
    return ticks;
}

// Строит "d" для <path>, разрывая линию (новый "M") там, где формула не
// определена или улетает далеко за видимую область — иначе разрыв рисовался
// бы как прямая через весь график.
function buildCurvePath(expr: string, b: Bounds): string {
    let d = '';
    let drawing = false;
    const yMargin = b.yMax - b.yMin;
    for (let i = 0; i <= CURVE_SAMPLES; i++) {
        const x = b.xMin + (i / CURVE_SAMPLES) * (b.xMax - b.xMin);
        const y = safeEvaluate(expr, { x });
        if (y === null || y < b.yMin - yMargin || y > b.yMax + yMargin) {
            drawing = false;
            continue;
        }
        const px = toPx(x, b);
        const py = toPy(y, b);
        d += `${drawing ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)} `;
        drawing = true;
    }
    return d.trim();
}

const SlopeField = ({ difficulty = 3, tasksSource, onComplete }: SlopeFieldProps) => {
    const [started, setStarted] = useState(false);
    const [roundIndex, setRoundIndex] = useState(0);
    const [currentTier, setCurrentTier] = useState(difficulty);
    const [streak, setStreak] = useState(0);
    const [score, setScore] = useState(0);
    // Правила посреди раунда: окно поверх поля, таймеров у раунда нет — он просто ждёт.
    const [showRules, setShowRules] = useState(false);
    const [usedTaskIds, setUsedTaskIds] = useState<Set<string>>(new Set());
    const [currentTask, setCurrentTask] = useState<SlopeFieldTask | null>(null);
    const [attempt, setAttempt] = useState<AttemptState>(initialAttempt);
    // Шаги по полю: пройденные точки после старта, отвергнутые наклоны текущего шага.
    const [walked, setWalked] = useState<Point[]>([]);
    const [wrongSlopes, setWrongSlopes] = useState<number[]>([]);
    const showFeedback = attempt.phase === 'resolved';

    const totalRounds = Math.min(TOTAL_ROUNDS, tasksSource.length || TOTAL_ROUNDS);
    const maxScore = totalRounds * POINTS_PER_ROUND;

    const pickNextTask = (tier: number, used: Set<string>): SlopeFieldTask | null => {
        const pool = tasksSource.filter(t => !used.has(t.id));
        if (pool.length === 0) return null;
        const sorted = [...pool].sort((a, b) => Math.abs(a.difficulty - tier) - Math.abs(b.difficulty - tier));
        return sorted[0];
    };

    const startRound = (tier: number, used: Set<string>) => {
        const task = pickNextTask(tier, used);
        setCurrentTask(task);
        setAttempt(initialAttempt());
        setWalked([]);
        setWrongSlopes([]);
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

    const bounds: Bounds | null = useMemo(() => {
        if (!currentTask) return null;
        return viewBounds(currentTask.startPoint);
    }, [currentTask]);

    const ticks = useMemo(() => {
        if (!currentTask || !bounds) return [];
        return buildTicks(currentTask.fieldExpression, bounds);
    }, [currentTask, bounds]);

    const curvePaths = useMemo(() => {
        if (!currentTask || !bounds) return [];
        return currentTask.options.map(opt => buildCurvePath(opt, bounds));
    }, [currentTask, bounds]);

    const handleAnswer = (option: string) => {
        if (showFeedback || !currentTask) return;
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
                Поле направлений показывает, куда «течёт» решение уравнения. Сначала
                сделайте из отмеченной точки {STEPS} шага: подставьте точку в уравнение и
                выберите наклон отрезка. Потом выберите кривую, наклон которой всюду
                совпадает с полем: ломаная из шагов — только приближение.
                {' '}{totalRounds} раундов, сложность подстраивается под вас.
            </p>
            <div className="mb-5 text-left">
                <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">С чего начать</p>
                <FirstMoveSteps gameId="slope-field" />
                <TeachesNote gameId="slope-field" />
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
                        <span className="text-3xl text-white font-serif leading-none">y'</span>
                    </div>
                    <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2 transition-colors">Наклон</h2>
                    {rulesText}
                    <IntroActions className="-bottom-4 bg-white dark:bg-gray-900">
                        <Button onClick={handleStart} fullWidth>Начать</Button>
                    </IntroActions>
                </div>
            </div>
        );
    }

    if (!currentTask || !bounds) {
        return (
            <div className="h-full flex items-center justify-center text-sm text-gray-400 dark:text-slate-500 px-4 text-center">
                Заданий для этой сложности не нашлось — попробуйте позже.
            </div>
        );
    }

    const startPx = toPx(currentTask.startPoint[0], bounds);
    const startPy = toPy(currentTask.startPoint[1], bounds);
    const showAxisX = bounds.yMin <= 0 && bounds.yMax >= 0;
    const showAxisY = bounds.xMin <= 0 && bounds.xMax >= 0;

    const path: Point[] = [currentTask.startPoint, ...walked];
    const here = path[path.length - 1];
    const stepNumber = path.length;
    // null — шаги пройдены или наклон в точке не определён: пора выбирать кривую.
    const choices = walked.length < STEPS ? slopeChoices(currentTask.fieldExpression, here) : null;
    const coords = ([x, y]: Point) => `(${formatSlope(x)}; ${formatSlope(y)})`;
    const last = walked.length ? { from: path[path.length - 2], to: here } : null;
    const lastSlope = last ? slopeAt(currentTask.fieldExpression, last.from)! : 0;
    const wrongSlope = wrongSlopes.at(-1);

    const chooseSlope = (value: number, correct: boolean) => {
        if (!correct) { setWrongSlopes((w) => [...w, value]); return; }
        setWalked((w) => [...w, stepFrom(here, slopeAt(currentTask.fieldExpression, here)!)]);
        setWrongSlopes([]);
    };

    const stepNote = wrongSlope !== undefined
        ? `Нет. С наклоном ${formatSlope(wrongSlope)} отрезок ушёл бы в точку ${coords(stepFrom(here, wrongSlope))} — не вдоль штриха. Подставьте x = ${formatSlope(here[0])}, y = ${formatSlope(here[1])} в правую часть ещё раз.`
        : last
            ? `Верно: в точке ${coords(last.from)} наклон ${formatSlope(lastSlope)}. За ${formatSlope(STEP)} вправо высота меняется на ${formatSlope(lastSlope * STEP)} — новая точка ${coords(last.to)}.`
            : '';

    // Неверная кривая: показать точку, где её наклон расходится с уравнением.
    const wrongCurve = !showFeedback ? attempt.wrong.at(-1) : undefined;
    const miss = wrongCurve ? slopeMismatch(currentTask.fieldExpression, wrongCurve, currentTask.startPoint) : null;
    const missNote = miss
        ? `У этой кривой в точке ${coords([miss.x, miss.y])} наклон ${formatSlope(miss.curveSlope)}, а уравнение требует ${formatSlope(miss.fieldSlope)}.`
        : '';

    return (
        <div className="h-full flex flex-col overflow-y-auto overscroll-contain bg-white dark:bg-gray-900 transition-colors">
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
                    <h3 className="mb-3 text-lg font-extrabold text-gray-900 dark:text-white">Наклон</h3>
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
                    <MathExpr expr={currentTask.fieldExpression} lhs="y'" />, &nbsp; старт: {coords(currentTask.startPoint)}
                </p>
                <h3 className="text-base font-semibold text-gray-900 dark:text-white transition-colors">
                    {choices
                        ? <>Шаг {stepNumber} из {STEPS}: какой наклон в точке <span className="whitespace-nowrap">{coords(here)}</span>?</>
                        : currentTask.question}
                </h3>
            </div>

            {/* Поле направлений + кандидатные кривые */}
            {/* После ответа график уступает место разбору, чтобы «Дальше» оставалась на экране. */}
            <div className={`flex-1 ${showFeedback ? 'min-h-[7rem]' : 'min-h-[11rem]'} flex items-center justify-center px-2 py-1`}>
                <svg
                    viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
                    className="w-full h-full max-w-[340px] max-h-[340px]"
                    style={{ aspectRatio: '1 / 1' }}
                >
                    {showAxisY && (
                        <line x1={toPx(0, bounds)} y1={0} x2={toPx(0, bounds)} y2={VIEW_SIZE} stroke="currentColor" className="text-gray-200 dark:text-slate-700" strokeWidth={1} />
                    )}
                    {showAxisX && (
                        <line x1={0} y1={toPy(0, bounds)} x2={VIEW_SIZE} y2={toPy(0, bounds)} stroke="currentColor" className="text-gray-200 dark:text-slate-700" strokeWidth={1} />
                    )}
                    {ticks.map((t, i) => (
                        <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="currentColor" className="text-gray-300 dark:text-slate-600" strokeWidth={1.5} strokeLinecap="round" />
                    ))}
                    {/* Кривые-кандидаты — только после шагов: иначе наклон читают по ним. */}
                    {!choices && currentTask.options.map((opt, i) => {
                        // Последняя отвергнутая остаётся яркой, пока на ней показано расхождение;
                        // прежние гаснут, а после ответа остаётся только верная.
                        const dimmed = (attempt.wrong.includes(opt) && !(miss && opt === wrongCurve))
                            || (showFeedback && opt !== currentTask.correctAnswer);
                        return (
                            <path
                                key={opt}
                                data-testid="slope-curve"
                                d={curvePaths[i]}
                                fill="none"
                                stroke={OPTION_COLORS[i % OPTION_COLORS.length]}
                                strokeWidth={dimmed ? 1 : 2.5}
                                opacity={dimmed ? 0.25 : 1}
                            />
                        );
                    })}
                    {walked.length > 0 && (
                        <polyline
                            data-testid="slope-path"
                            points={path.map(([x, y]) => `${toPx(x, bounds).toFixed(1)},${toPy(y, bounds).toFixed(1)}`).join(' ')}
                            fill="none" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round"
                            className="stroke-gray-800 dark:stroke-white"
                            // На этапе выбора бледный: это приближение, а не ориентир.
                            opacity={choices ? 1 : 0.35}
                        />
                    )}
                    {walked.map(([x, y], i) => <circle key={i} cx={toPx(x, bounds)} cy={toPy(y, bounds)} r={4} opacity={choices ? 1 : 0.35} className="fill-gray-800 dark:fill-white" />)}
                    {miss && (() => {
                        // Короткий отрезок требуемого наклона поверх отвергнутой кривой.
                        const half = 0.3 / Math.sqrt(1 + miss.fieldSlope ** 2);
                        return (
                            <g data-testid="slope-miss">
                                <line
                                    x1={toPx(miss.x - half, bounds)} y1={toPy(miss.y - half * miss.fieldSlope, bounds)}
                                    x2={toPx(miss.x + half, bounds)} y2={toPy(miss.y + half * miss.fieldSlope, bounds)}
                                    stroke="#F59E0B" strokeWidth={4} strokeLinecap="round"
                                />
                                <circle cx={toPx(miss.x, bounds)} cy={toPy(miss.y, bounds)} r={5} fill="#F59E0B" />
                            </g>
                        );
                    })()}
                    {choices && wrongSlope !== undefined && (
                        <line
                            data-testid="slope-ghost"
                            x1={toPx(here[0], bounds)} y1={toPy(here[1], bounds)}
                            x2={toPx(here[0] + STEP, bounds)} y2={toPy(here[1] + wrongSlope * STEP, bounds)}
                            stroke="#F59E0B" strokeWidth={3} strokeDasharray="6 4"
                        />
                    )}
                    {choices && (
                        <circle cx={toPx(here[0], bounds)} cy={toPy(here[1], bounds)} r={11} fill="none" strokeWidth={2} className="stroke-brand animate-pulse motion-reduce:animate-none" />
                    )}
                    <circle cx={startPx} cy={startPy} r={5} fill="#1F2937" className="dark:fill-white" />
                    <circle cx={startPx} cy={startPy} r={8} fill="none" stroke="#1F2937" className="dark:stroke-white" strokeWidth={1.5} opacity={0.4} />
                </svg>
            </div>

            {/* Что получилось после хода — сразу под графиком. */}
            <p
                role="status"
                data-testid="slope-feedback"
                className={`flex-shrink-0 px-4 text-center text-sm ${wrongSlope !== undefined || missNote
                    ? 'text-amber-700 dark:text-amber-300' : 'text-gray-600 dark:text-gray-300'}`}
            >
                {!showFeedback && (missNote || stepNote)}
            </p>

            {choices ? (
                <div className="flex-shrink-0 px-4 pt-2 pb-4" data-testid="slope-step">
                    <p className="mb-2 text-center text-xs text-gray-500 dark:text-slate-400">
                        Подставьте x = {formatSlope(here[0])}, y = {formatSlope(here[1])} в правую часть и выберите наклон отрезка.
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                        {choices.map(({ value, correct }) => (
                            <button
                                key={`${stepNumber}:${value}`}
                                type="button"
                                data-slope={value}
                                aria-label={`Наклон ${formatSlope(value)}`}
                                disabled={wrongSlopes.includes(value)}
                                onClick={() => chooseSlope(value, correct)}
                                className="min-h-11 rounded-2xl border-2 border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-base font-bold text-gray-900 dark:text-white [@media(hover:hover)]:hover:border-brand disabled:opacity-40"
                            >
                                {formatSlope(value)}
                            </button>
                        ))}
                    </div>
                </div>
            ) : (
                <>
                    {!showFeedback && walked.length > 0 && !missNote && (
                        <p className="flex-shrink-0 px-4 pt-1 text-center text-xs text-gray-500 dark:text-slate-400">
                            Путь — только приближение. У какой кривой наклон всюду совпадает с полем?
                        </p>
                    )}
            {/* Варианты ответа */}
            <div className="flex-shrink-0 px-4 pt-1 pb-4 grid grid-cols-2 gap-2">
                {currentTask.options.map((option, i) => {
                    // После ответа остаётся только верный вариант — место достаётся графику.
                    if (showFeedback && option !== currentTask.correctAnswer) return null;
                    const look = optionLook(attempt, option, currentTask.correctAnswer);
                    return (
                        <button
                            key={option}
                            type="button"
                            disabled={look !== 'idle'}
                            aria-pressed={attempt.selected === option}
                            onClick={() => handleAnswer(option)}
                            style={{ padding: '0.5rem' }}
                            className={`flex min-h-11 items-center gap-2.5 border-2 rounded-2xl text-sm font-bold transition-colors ${showFeedback ? 'col-span-2 justify-center' : ''} ${OPTION_LOOK_CLASS[look].replace('hover:border-brand', '[@media(hover:hover)]:hover:border-brand')}`}
                        >
                            <span
                                className="w-5 h-5 flex-shrink-0 rounded-full flex items-center justify-center text-[11px] font-bold text-white"
                                style={{ backgroundColor: OPTION_COLORS[i % OPTION_COLORS.length] }}
                            >
                                {OPTION_LETTERS[i % OPTION_LETTERS.length]}
                            </span>
                            {/* data-option — исходная строка ответа: показ и сравнение разделены. */}
                            <span className="min-w-0 overflow-x-auto" data-option={option}><MathExpr expr={option} lhs="y" /></span>
                        </button>
                    );
                })}
            </div>

                </>
            )}
            {showFeedback && walked.length > 0 && (
                <p className="flex-shrink-0 px-4 pb-1 text-center text-xs text-gray-500 dark:text-slate-400" data-testid="slope-exact">
                    Точное решение проверяют подстановкой в уравнение. Ломаная из {STEPS} шагов — только приближение.
                </p>
            )}

            <PracticeFeedback attempt={attempt} hints={currentTask.hints} kind="slope" correctAnswer={currentTask.correctAnswer} />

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

export default SlopeField;
