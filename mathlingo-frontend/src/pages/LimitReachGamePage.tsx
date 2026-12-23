// src/pages/LimitReachGamePage.tsx
//
// Обвязка «Дотянется ли»: выбор захода, прогресс с бэкенда и телеметрия.
// Сам игровой цикл — в LimitReachGame; здесь только сеть.
//
// game_id = 'limit_reach'; метрика рекорда — число шагов, за которое взята
// цель (меньше лучше). Если генератор не дотянулся, метрику не шлём вовсе.
import { useNavigate } from 'react-router-dom';
import LimitReachGame from '../components/games/LimitReachGame';
import { REACH_LEVELS } from '../games/limitReach/levels';
import { formatNumber, stepsPhrase } from '../games/limitReach/generator';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const LimitReachGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('limit_reach', REACH_LEVELS);

    const handlePick = (label: string) => {
        if (activeIndex === null) return;
        track('move_made', { op: 'pick', label });
    };

    const handleComplete = async (result: {
        stars: 0 | 1 | 2 | 3; label: string; steps: number | null; timeMs: number;
    }) => {
        if (activeIndex === null) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        const metric = result.steps ?? undefined;
        await finishLevel({
            stars: result.stars,
            metric: metric,
            payload: { label: result.label, steps: result.steps, time_ms: result.timeMs },
        });
    };

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <LimitReachGame
                        key={activeLevel.level_id}
                        level={activeLevel}
                        bestMetric={progress[activeLevel.level_id]?.best_metric}
                        bestStars={progress[activeLevel.level_id]?.best_stars}
                        hasNextLevel={hasNextLevel}
                        onPick={handlePick}
                        onComplete={handleComplete}
                        onExit={exitLevel}
                        onNextLevel={nextLevel}
                    />
                ) : (
                    <>
                        <button
                            type="button"
                            onClick={() => goToCatalog(navigate)}
                            className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                        >
                            ← Ко всем играм
                        </button>
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Дотянется ли</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Каждый генератор выдаёт всё меньше, и его сумма упирается в потолок a / (1 − r).
                            Выберите тот, что возьмёт цель за меньшее число шагов — а иные не возьмут её никогда.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {REACH_LEVELS.map((level, index) => {
                                const best = progress[level.level_id];
                                return (
                                    <li key={level.level_id}>
                                        <button
                                            type="button"
                                            onClick={() => startLevel(index)}
                                            className="w-full flex items-center justify-between gap-4 p-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors text-left"
                                        >
                                            <div>
                                                <div className="font-medium text-gray-900 dark:text-white">{level.title}</div>
                                                <div className="text-xs text-gray-400 dark:text-gray-500">
                                                    Тир {level.tier} · цель {formatNumber(level.target)}
                                                    {!level.showCeiling && ' · потолки скрыты'}
                                                    {typeof best?.best_metric === 'number' && (best.best_stars ?? 0) > 0
                                                        && ` · рекорд ${stepsPhrase(best.best_metric)}`}
                                                </div>
                                            </div>
                                            <div className="text-amber-500 text-sm shrink-0">
                                                {best && best.best_stars > 0
                                                    ? `${'★'.repeat(best.best_stars)}${'☆'.repeat(3 - best.best_stars)}`
                                                    : <span className="text-gray-300 dark:text-gray-600">☆☆☆</span>}
                                            </div>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </>
                )}
            </div>
        </div>
    );
};

export default LimitReachGamePage;
