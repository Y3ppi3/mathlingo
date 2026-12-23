// src/pages/BalanceScalesGamePage.tsx
//
// Обвязка игры «Уравнение-весы» (Ф4): выбор уровня, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в BalanceScalesGame; здесь сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), move_made/level_complete/level_abandon идут в неё,
// завершение закрывает. Всё через общий api-инстанс — CSRF проставляется
// автоматически, поэтому очки/события не теряются на 403.
//
// game_id = 'balance-scales'; метрика рекорда — число промахов и подсказок
// (меньше лучше), как у «Стрелки Судьбы» метрика — число подсмотренных тиков.
//
// Navbar здесь не рендерим: App.tsx ставит его глобально.
import { useNavigate } from 'react-router-dom';
import BalanceScalesGame from '../components/games/BalanceScalesGame';
import { BALANCE_LEVELS } from '../games/balanceScales/levels';
import { opLabel, type Op } from '../games/balanceScales/engine';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const BalanceScalesGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для всех
    // внутренних игр, см. hooks/useGameLevels.
    const {
        best, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('balance-scales', BALANCE_LEVELS);

    // Пишем и полезные ходы, и промахи: по разбору промахов видно, какие
    // операции школьники путают чаще всего (аналитика игр, admin/games-analytics).
    const handleMove = (op: Op, helpful: boolean) =>
        track('move_made', { op: opLabel(op), helpful });

    const handleHint = () => track('hint_used');

    const handleComplete = (result: { mistakes: number; hints: number; stars: 1 | 2 | 3; timeMs: number }) =>
        finishLevel({
            stars: result.stars,
            metric: result.mistakes + result.hints,
            payload: { mistakes: result.mistakes, hints: result.hints, time_ms: result.timeMs },
        });

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <BalanceScalesGame
                        key={activeLevel.level_id}
                        level={activeLevel}
                        bestStars={best(activeLevel.level_id)?.best_stars}
                        bestMetric={best(activeLevel.level_id)?.best_metric}
                        hasNextLevel={hasNextLevel}
                        onMove={handleMove}
                        onHint={handleHint}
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Уравнение-весы</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Уравнение — это весы. Делай с обеими чашами одно и то же, пока слева не останется голый x.
                            Выбирай любой уровень — все открыты.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {BALANCE_LEVELS.map((level, index) => {
                                const record = best(level.level_id);
                                return (
                                    <li key={level.level_id}>
                                        <button
                                            type="button"
                                            onClick={() => startLevel(index)}
                                            data-testid={`level-${level.level_id}`}
                                            className="w-full flex items-center justify-between gap-4 p-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors text-left"
                                        >
                                            <div>
                                                <div className="font-medium text-gray-900 dark:text-white">{level.title}</div>
                                                <div className="text-xs text-gray-400 dark:text-gray-500">
                                                    Сложность {level.difficulty} · ходов по-хорошему {level.par}
                                                </div>
                                            </div>
                                            <div className="text-amber-500 text-sm shrink-0">
                                                {record && record.best_stars > 0
                                                    ? `${'★'.repeat(record.best_stars)}${'☆'.repeat(3 - record.best_stars)}`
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

export default BalanceScalesGamePage;
