// src/pages/InfiniteDescentGamePage.tsx
//
// Обвязка «Бесконечного спуска»: выбор спуска, прогресс с бэкенда и телеметрия.
// Сам игровой цикл — в InfiniteDescentGame; здесь только сеть.
//
// game_id = 'infinite_descent'; метрика рекорда — промах мимо безопасной
// глубины в этажах (меньше лучше, 0 = точно в цель). За оборванную верёвку
// метрику не шлём вовсе: «рекорд 0 этажей» у того, кто ни разу не дошёл,
// вводил бы в заблуждение.
import { useNavigate } from 'react-router-dom';
import InfiniteDescentGame from '../components/games/InfiniteDescentGame';
import { DESCENT_LEVELS } from '../games/infiniteDescent/levels';
import { formatAmount } from '../games/infiniteDescent/series';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const InfiniteDescentGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('infinite_descent', DESCENT_LEVELS);

    const handleMove = (floor: number) => {
        if (activeIndex === null) return;
        track('move_made', { op: 'descend', floor });
    };

    const handleComplete = async (result: {
        stars: 0 | 1 | 2 | 3; floor: number; miss: number; snapped: boolean; timeMs: number;
    }) => {
        if (activeIndex === null) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        const metric = result.snapped || result.floor === 0 ? undefined : result.miss;
        await finishLevel({
            stars: result.stars,
            metric: metric,
            payload: { floor: result.floor, miss: result.miss, snapped: result.snapped, time_ms: result.timeMs },
        });
    };

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <InfiniteDescentGame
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Бесконечный спуск</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Каждый этаж добавляет очередной член ряда, а верёвка держит известный вес. Уйдите с самого
                            глубокого этажа, на котором она ещё цела. Удачи здесь нет — только оценка хвоста ряда.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {DESCENT_LEVELS.map((level, index) => {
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
                                                    Тир {level.tier} · верёвка держит {formatAmount(level.limit)}
                                                    {typeof best?.best_metric === 'number' && (best.best_stars ?? 0) > 0
                                                        && (best.best_metric === 0
                                                            ? ' · пройден точно'
                                                            : ` · лучший промах ${best.best_metric}`)}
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

export default InfiniteDescentGamePage;
