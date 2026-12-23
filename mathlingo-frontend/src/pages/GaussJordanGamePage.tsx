// src/pages/GaussJordanGamePage.tsx
//
// Обвязка игры «Побег Гаусса-Жордана» (Фаза 2): выбор уровня, прогресс с
// бэкенда и телеметрия. Сам игровой цикл — в GaussJordanGame; здесь сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), move_made/level_complete/level_abandon идут в неё,
// завершение закрывает сессию (end_session). Всё через общий api-инстанс —
// CSRF проставляется автоматически, поэтому очки/события не теряются на 403.
import { useNavigate } from 'react-router-dom';
import GaussJordanGame, { type RowOpType } from '../components/games/GaussJordanGame';
import { GAUSS_JORDAN_LEVELS } from '../games/gaussJordan/levels';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const GaussJordanGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('gauss_jordan', GAUSS_JORDAN_LEVELS);

    const handleMove = (opType: RowOpType) => {
        if (activeIndex === null) return;
        track('move_made', { op: opType });
    };

    const handleComplete = async (result: { moves: number; stars: 1 | 2 | 3; timeMs: number }) => {
        if (activeIndex === null) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        await finishLevel({
            stars: result.stars,
            metric: result.moves,
            payload: { moves: result.moves, time_ms: result.timeMs },
        });
    };

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <GaussJordanGame
                        key={activeLevel.level_id}
                        level={activeLevel}
                        bestStars={progress[activeLevel.level_id]?.best_stars}
                        bestMetric={progress[activeLevel.level_id]?.best_metric}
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Побег Гаусса-Жордана</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Обращайте матрицу элементарными преобразованиями строк. Выберите уровень — все открыты.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {GAUSS_JORDAN_LEVELS.map((level, index) => {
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
                                                    Сложность {level.difficulty} · пар {level.par}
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

export default GaussJordanGamePage;
