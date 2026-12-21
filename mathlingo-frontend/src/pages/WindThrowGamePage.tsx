// src/pages/WindThrowGamePage.tsx
//
// Обвязка «Метания по ветру»: выбор прогноза, прогресс с бэкенда и телеметрия.
// Сам игровой цикл — в WindThrowGame; здесь только сеть.
//
// game_id = 'wind_throw'; метрика рекорда — промах в удвоенных единицах
// (меньше лучше, 0 = точно в цель).
import { useNavigate } from 'react-router-dom';
import WindThrowGame from '../components/games/WindThrowGame';
import { WIND_LEVELS } from '../games/windThrow/levels';
import { formatDrift } from '../games/windThrow/wind';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const WindThrowGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('wind_throw', WIND_LEVELS);

    const handleMove = () => {
        if (activeIndex === null) return;
        track('move_made', { op: 'aim' });
    };

    const handleComplete = async (result: {
        stars: 0 | 1 | 2 | 3; miss2: number; drift2: number; launch: number; timeMs: number;
    }) => {
        if (activeIndex === null) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        await finishLevel({
            stars: result.stars,
            metric: result.miss2,
            payload: { miss2: result.miss2, drift2: result.drift2, launch: result.launch, time_ms: result.timeMs },
        });
    };

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <WindThrowGame
                        key={activeLevel.level_id}
                        level={activeLevel}
                        bestMetric={progress[activeLevel.level_id]?.best_metric}
                        bestStars={progress[activeLevel.level_id]?.best_stars}
                        hasNextLevel={hasNextLevel}
                        onMove={handleMove}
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Метание по ветру</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Снос снаряда — это площадь под кривой ветра за время полёта. Ветер дует в обе стороны,
                            и участки гасят друг друга: выберите момент броска так, чтобы снос совпал с нужным.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {WIND_LEVELS.map((level, index) => {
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
                                                    Тир {level.tier} · снос {formatDrift(level.target2)} · {level.minutes} мин прогноза
                                                    {typeof best?.best_metric === 'number' && (best.best_stars ?? 0) > 0
                                                        && (best.best_metric === 0
                                                            ? ' · пройден точно'
                                                            : ` · лучший промах ${formatDrift(best.best_metric).replace('+', '')}`)}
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

export default WindThrowGamePage;
