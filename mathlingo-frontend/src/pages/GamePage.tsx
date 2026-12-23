// src/pages/GamePage.tsx
import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { assignmentContext } from '../games/learningContext';
import { LogOut, AlertTriangle } from 'lucide-react';
import Button from '../components/ui/Button';
import RewardPopup from '../components/adventure/RewardPopup';
import TransferCheck from '../components/learning/TransferCheck';
import { TRANSFER_TASKS } from '../games/transferTasks';
import { mockGameData } from '../utils/gameMockData';
import {
    fetchActiveGameScenario,
    getGameCatalog,
    submitGameAttempt,
    type AssignmentRecordResult,
    DerivFallGameConfig,
    IntegralBuilderGameConfig,
    MathLabGameConfig,
    mapIntegralBuilderProblems,
    mapLimitsTasks,
    mapSeriesTasks,
    mapSlopeFieldTasks,
} from '../api/studentApi';
import { goToCatalog } from '../utils/catalogReturn';

// Игры грузятся по требованию, а не все пять сразу. Статический импорт тянул
// на страницу и mathjs, и recharts (SlopeField с зависимостями — около 1,4 МБ),
// причём даже тому, кто открыл «Падение производных», где ни то ни другое не
// нужно. С lazy пользователь скачивает ровно ту игру, в которую зашёл.
const DerivFall       = lazy(() => import('../components/games/DerivFall'));
const IntegralBuilder = lazy(() => import('../components/games/IntegralBuilder'));
const LimitsApproach  = lazy(() => import('../components/games/LimitsApproach'));
const SeriesFilling   = lazy(() => import('../components/games/SeriesFilling'));
const SlopeField      = lazy(() => import('../components/games/SlopeField'));

// Navbar = p-4 (16px) + h-16 (64px) + p-4 (16px) = 96px
const NAVBAR_HEIGHT = 96;

const GameFallback = () => (
    <div className="flex items-center justify-center py-24">
        <div className="w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
    </div>
);

const GamePage = () => {
    const { subjectId, gameId } = useParams<{ subjectId: string; gameId: string }>();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const { t } = useTranslation('learning');
    // Результат записи в назначение (если игра открыта из него).
    const [assignmentResult, setAssignmentResult] = useState<AssignmentRecordResult | null>(null);
    const inAssignment = assignmentContext() !== null;

    const customDifficulty = searchParams.get('difficulty') ? parseInt(searchParams.get('difficulty')!, 10) : undefined;
    const customReward     = searchParams.get('reward')     ? parseInt(searchParams.get('reward')!,     10) : undefined;

    const [loading, setLoading]             = useState(true);
    const [error, setError]                 = useState<string | null>(null);
    const [gameCompleted, setGameCompleted] = useState(false);
    // Самостоятельная задача после раундов («Приближение», «Наполнение»).
    const [showTransfer, setShowTransfer] = useState(false);
    const [score, setScore]                 = useState(0);
    const [maxScore, setMaxScore]           = useState(0);
    const [gameInfo, setGameInfo]           = useState<{
        title: string; description: string; difficulty: number; rewardPoints: number;
    } | null>(null);
    const [derivFallConfig, setDerivFallConfig] = useState<DerivFallGameConfig | null>(null);
    const [integralBuilderConfig, setIntegralBuilderConfig] = useState<IntegralBuilderGameConfig | null>(null);
    const [limitsConfig, setLimitsConfig] = useState<MathLabGameConfig | null>(null);
    const [seriesConfig, setSeriesConfig] = useState<MathLabGameConfig | null>(null);
    const [slopeFieldConfig, setSlopeFieldConfig] = useState<MathLabGameConfig | null>(null);
    const [showExitConfirm, setShowExitConfirm] = useState(false);

    // R3 task 6: сценарий, за который отчитываемся попыткой по завершении
    // сессии — id из fetchActiveGameScenario, а не из URL (gameId — это
    // мнемоника механики, не id сценария).
    const activeScenarioIdRef = useRef<number | null>(null);
    const sessionStartRef = useRef<number | null>(null);

    useEffect(() => {
        const loadGameInfo = async () => {
            setLoading(true);
            activeScenarioIdRef.current = null;
            try {
                if (!gameId || !(gameId in mockGameData)) {
                    setError('Игра не найдена');
                    return;
                }

                const base = mockGameData[gameId as keyof typeof mockGameData];
                // Название и описание — из каталога, он единый источник. В
                // mockGameData они остаются только запасом на случай, когда
                // бэкенд недоступен (ради этого файл и заводился). Пока
                // заголовок брался оттуда напрямую, игрок видел «DerivFall»
                // даже после переименования игры в каталоге.
                let { title, description } = base;
                try {
                    const entry = (await getGameCatalog()).find((g) => g.id === gameId);
                    if (entry) {
                        title = entry.title;
                        description = entry.description;
                    }
                } catch {
                    /* каталог не ответил — покажем запасное название */
                }
                setGameInfo({
                    ...base,
                    title,
                    description,
                    difficulty:   customDifficulty !== undefined ? customDifficulty : base.difficulty,
                    rewardPoints: customReward     !== undefined ? customReward     : base.rewardPoints,
                });

                if (gameId === 'deriv-fall') {
                    const scenario = await fetchActiveGameScenario<DerivFallGameConfig>('derivfall');
                    setDerivFallConfig(scenario.config);
                    activeScenarioIdRef.current = scenario.id;
                } else if (gameId === 'integral-builder') {
                    const scenario = await fetchActiveGameScenario<IntegralBuilderGameConfig>('integralbuilder');
                    setIntegralBuilderConfig(scenario.config);
                    activeScenarioIdRef.current = scenario.id;
                } else if (gameId === 'limits-approach') {
                    const scenario = await fetchActiveGameScenario<MathLabGameConfig>('mathlab', 'limits');
                    setLimitsConfig(scenario.config);
                    activeScenarioIdRef.current = scenario.id;
                } else if (gameId === 'series-filling') {
                    const scenario = await fetchActiveGameScenario<MathLabGameConfig>('mathlab', 'series');
                    setSeriesConfig(scenario.config);
                    activeScenarioIdRef.current = scenario.id;
                } else if (gameId === 'slope-field') {
                    const scenario = await fetchActiveGameScenario<MathLabGameConfig>('mathlab', 'slopefield');
                    setSlopeFieldConfig(scenario.config);
                    activeScenarioIdRef.current = scenario.id;
                }
                sessionStartRef.current = Date.now();
            } catch (err) {
                // Различаем: игру сняли с публикации, сценарий отозван,
                // заданий нет вовсе — или это сбой сервера/сети.
                const code = axios.isAxiosError(err) ? (err.response?.data as { detail?: { code?: string } } | undefined)?.detail?.code : undefined;
                if (code === 'game_archived' || code === 'scenario_withdrawn' || code === 'scenario_missing') {
                    setError(t(`game.unavailable.${code}`));
                } else if (axios.isAxiosError(err) && err.response?.status === 404) {
                    setError(t('game.unavailable.scenario_missing'));
                } else {
                    setError(t('game.loadFailed'));
                }
            } finally {
                setLoading(false);
            }
        };
        loadGameInfo();
    }, [gameId, customDifficulty, customReward, t]);

    const handleGameComplete = (finalScore: number, finalMaxScore: number) => {
        setScore(finalScore);
        setMaxScore(finalMaxScore);
        setGameCompleted(true);

        // Best-effort: попытка — это телеметрия/mastery, не должна блокировать
        // экран награды, если бэкенд недоступен.
        if (activeScenarioIdRef.current !== null) {
            const timeSpentMs = sessionStartRef.current !== null ? Date.now() - sessionStartRef.current : undefined;
            submitGameAttempt(activeScenarioIdRef.current, finalScore, finalMaxScore, timeSpentMs)
                .then(res => { if (res.assignment) setAssignmentResult(res.assignment); })
                .catch(err => console.error('Не удалось записать попытку игры:', err));
        }
    };

    // Открыта с /games/{id} (каталог, маршрут, задание) — назад в каталог;
    // со старого адреса предмета — на его карту, как раньше.
    const handleReturnToMap = () => (subjectId ? navigate(`/subject/${subjectId}/map`) : goToCatalog(navigate));
    const handleExitClick   = () => setShowExitConfirm(true);
    const handleCancelExit  = () => setShowExitConfirm(false);

    const transferTask = gameId === 'limits-approach' || gameId === 'series-filling' ? TRANSFER_TASKS[gameId] : null;

    const renderGame = () => {
        const game = renderGameComponent();
        // Ленивые игры обязаны быть под Suspense — иначе React бросит исключение
        // на первом же кадре, пока чанк ещё летит по сети.
        return game === null ? null : <Suspense fallback={<GameFallback />}>{game}</Suspense>;
    };

    const renderGameComponent = () => {
        if (!gameId) return null;
        switch (gameId) {
            case 'deriv-fall':
                if (!derivFallConfig) return null;
                return (
                    <DerivFall
                        difficulty={customDifficulty !== undefined ? customDifficulty : derivFallConfig.difficulty}
                        timeLimit={derivFallConfig.time_limit}
                        problemsSource={derivFallConfig.problems}
                        onComplete={handleGameComplete}
                        forcePause={showExitConfirm}
                    />
                );
            case 'integral-builder':
                if (!integralBuilderConfig) return null;
                return (
                    <IntegralBuilder
                        initialDifficulty={customDifficulty !== undefined ? customDifficulty : integralBuilderConfig.initial_difficulty}
                        timeLimit={integralBuilderConfig.time_limit}
                        problemsSource={mapIntegralBuilderProblems(integralBuilderConfig.problems)}
                        onComplete={handleGameComplete}
                    />
                );
            case 'limits-approach':
                if (!limitsConfig) return null;
                return (
                    <LimitsApproach
                        difficulty={customDifficulty !== undefined ? customDifficulty : limitsConfig.difficulty}
                        tasksSource={mapLimitsTasks(limitsConfig.tasks)}
                        onComplete={handleGameComplete}
                    />
                );
            case 'series-filling':
                if (!seriesConfig) return null;
                return (
                    <SeriesFilling
                        difficulty={customDifficulty !== undefined ? customDifficulty : seriesConfig.difficulty}
                        tasksSource={mapSeriesTasks(seriesConfig.tasks)}
                        onComplete={handleGameComplete}
                    />
                );
            case 'slope-field':
                if (!slopeFieldConfig) return null;
                return (
                    <SlopeField
                        difficulty={customDifficulty !== undefined ? customDifficulty : slopeFieldConfig.difficulty}
                        tasksSource={mapSlopeFieldTasks(slopeFieldConfig.tasks)}
                        onComplete={handleGameComplete}
                    />
                );
            default:
                return (
                    <div className="card-soft p-8 text-center">
                        <p className="text-gray-500 dark:text-gray-400 mb-4">Игра не найдена.</p>
                        <Button onClick={handleReturnToMap}>{subjectId ? 'Вернуться к карте' : t('game.backToGames')}</Button>
                    </div>
                );
        }
    };

    // z-30: слой игры выше подвала сайта (иначе его логотип с position: relative
    // ложился поверх поля и подсказок), но ниже навбара (z-50) и баннера техработ (z-40).
    const pageStyle = {
        paddingTop: NAVBAR_HEIGHT,
        height: '100dvh', // dvh учитывает мобильный браузер
    };

    // — Loading —
    if (loading) {
        return (
            <div className="fixed inset-0 z-30 bg-white dark:bg-gray-900 overflow-hidden select-none transition-colors flex flex-col" style={pageStyle}>
                <div className="flex-1 flex items-center justify-center">
                    <div className="flex items-center gap-3 text-gray-400 dark:text-gray-500">
                        <div className="w-5 h-5 border-2 border-brand border-t-transparent rounded-full animate-spin" />
                        Загрузка игры...
                    </div>
                </div>
            </div>
        );
    }

    // — Error —
    if (error) {
        return (
            <div className="fixed inset-0 z-30 bg-white dark:bg-gray-900 overflow-hidden select-none transition-colors" style={pageStyle}>
                <div className="flex items-center justify-center h-full px-4">
                    <div className="card-soft p-8 text-center max-w-sm w-full animate-pop-in">
                        <p className="text-cardinal text-lg font-bold mb-4">{error}</p>
                        <Button onClick={handleReturnToMap}>Вернуться к карте</Button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div
            className="fixed inset-0 z-30 bg-white dark:bg-gray-900 overflow-hidden select-none transition-colors flex flex-col"
            style={{ paddingTop: NAVBAR_HEIGHT }}
        >
            {/* Контент строго под Navbar — занимает оставшееся место */}
            <div className="flex-1 min-h-0 flex flex-col px-3 py-2 gap-2">
                {!gameCompleted ? (
                    <>
                        {/* Компактная шапка */}
                        <div className="flex-shrink-0 flex items-center justify-between px-4 py-2 bg-white dark:bg-gray-800 border-2 border-gray-100 dark:border-gray-700 rounded-2xl transition-colors">
                            <span className="text-sm font-extrabold text-gray-700 dark:text-gray-200 transition-colors">
                                {gameInfo?.title}
                            </span>
                            <button
                                style={{ padding: '0.375rem' }}
                                onClick={handleExitClick}
                                className="flex items-center justify-center w-11 h-11 -my-1.5 sm:my-0 sm:w-8 sm:h-8 rounded-xl text-gray-400 dark:text-gray-500 hover:text-cardinal dark:hover:text-cardinal hover:bg-cardinal/10 border-2 border-transparent hover:border-cardinal/30 transition-all"
                                aria-label="Выйти из игры"
                                title="Выйти из игры"
                            >
                                <LogOut className="w-4 h-4" />
                            </button>
                        </div>

                        {/* Контейнер игры */}
                        <div className="flex-1 min-h-0 rounded-2xl border-2 border-gray-100 dark:border-gray-700 overflow-hidden transition-colors">
                            {renderGame()}
                        </div>
                    </>
                ) : (
                    <div className="flex-1 flex flex-col items-center justify-center gap-3">
                        {inAssignment && (
                            <p role="status" data-assignment-result={assignmentResult ? (assignmentResult.recorded ? (assignmentResult.completed ? 'completed' : 'recorded') : assignmentResult.reason) : 'pending'}
                               className="max-w-sm text-center text-sm font-bold rounded-2xl px-4 py-2 bg-indigo-50 dark:bg-indigo-500/10 text-indigo-800 dark:text-indigo-200">
                                {!assignmentResult ? t('game.assignment.pending')
                                    : assignmentResult.recorded ? t(assignmentResult.completed ? 'game.assignment.completed' : 'game.assignment.recorded')
                                    : t(`game.assignment.reason.${assignmentResult.reason ?? 'other'}` as 'game.assignment.reason.other', { defaultValue: t('game.assignment.reason.other') })}
                            </p>
                        )}
                        {transferTask && showTransfer ? (
                            <div className="flex-1 min-h-0 w-full flex overflow-y-auto overscroll-contain">
                                <TransferCheck task={transferTask} onClose={handleReturnToMap} />
                            </div>
                        ) : (
                        <RewardPopup
                            score={score}
                            maxScore={maxScore || 10}
                            rewardPoints={gameInfo?.rewardPoints || 0}
                            onClose={handleReturnToMap}
                            onTransfer={transferTask ? () => setShowTransfer(true) : undefined}
                        />
                        )}
                    </div>
                )}
            </div>

            {/* Диалог подтверждения выхода */}
            {showExitConfirm && (
                <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[200] px-4">
                    <div className="card-soft p-6 max-w-sm w-full shadow-2xl animate-pop-in">
                        <div className="flex items-center gap-3 mb-3">
                            <div className="flex-shrink-0 w-10 h-10 rounded-2xl bg-cardinal/10 flex items-center justify-center">
                                <AlertTriangle className="w-5 h-5 text-cardinal" />
                            </div>
                            <h2 className="text-lg font-extrabold text-gray-900 dark:text-white transition-colors">
                                Выйти из игры?
                            </h2>
                        </div>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mb-6 transition-colors">
                            Прогресс текущей сессии будет потерян. Вы действительно хотите выйти?
                        </p>
                        <div className="flex gap-3">
                            <button
                                onClick={handleCancelExit}
                                className="btn-3d flex-1 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-200 dark:border-gray-600 text-sm text-gray-700 dark:text-gray-100 py-2.5 focus-visible:ring-gray-300"
                            >
                                Продолжить игру
                            </button>
                            <button
                                onClick={handleReturnToMap}
                                className="btn-3d flex-1 bg-cardinal hover:brightness-105 border-cardinal-shade text-white text-sm py-2.5 focus-visible:ring-cardinal"
                            >
                                Выйти
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default GamePage;