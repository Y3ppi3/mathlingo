// src/pages/SpeedMathGamePage.tsx
//
// Обвязка игры «Скоростной счёт» (Ф4): выбор блока, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в SpeedMathGame; здесь сеть.
//
// Одна сессия телеметрии на заход. Ответы шлём батчем в конце забега, а не по
// одному: за минуту их набирается два десятка, и слать двадцать запросов на
// спринте — гарантированные лаги ровно там, где важна отзывчивость.
//
// game_id = 'speed-math'; метрика рекорда — число ошибок (меньше лучше),
// звёзды — от набранного счёта.
//
// Navbar здесь не рендерим: App.tsx ставит его глобально.

import { useNavigate } from 'react-router-dom';
import SpeedMathGame from '../components/games/SpeedMathGame';
import { SPEED_MATH_LEVELS } from '../games/speedMath/levels';
import { type SpeedTask } from '../games/speedMath/engine';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const SpeedMathGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    //
    // Собственный буфер ответов (pendingRef) убран: ровно это уже делает
    // telemetryBuffer — копит частые события и отправляет их вместе с
    // ближайшим событием жизненного уровня. Своя копилка вдобавок теряла
    // весь забег, если игрок закрывал вкладку посередине.
    const {
        progress, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('speed-math', SPEED_MATH_LEVELS);

    // По разбору ответов видно, на чём именно спотыкаются: какие примеры чаще
    // всего берут неверный вариант (admin/games-analytics).
    const handleAnswer = (task: SpeedTask, chosen: number, correct: boolean) =>
        track('move_made', { prompt: task.prompt, chosen, answer: task.answer, correct });

    const handleComplete = (result: {
        score: number; stars: 1 | 2 | 3; wrong: number; bestStreak: number; timeMs: number;
    }) =>
        finishLevel({
            stars: result.stars,
            metric: result.wrong,
            payload: {
                score: result.score, wrong: result.wrong,
                best_streak: result.bestStreak, time_ms: result.timeMs,
            },
        });

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <SpeedMathGame
                        key={activeLevel.level_id}
                        level={activeLevel}
                        bestStars={progress[activeLevel.level_id]?.best_stars}
                        bestMetric={progress[activeLevel.level_id]?.best_metric}
                        hasNextLevel={hasNextLevel}
                        onAnswer={handleAnswer}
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Скоростной счёт</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Минута на устный счёт. Серия верных ответов поднимает множитель — ошибка сбрасывает его,
                            но времени не отнимает. Выбирай любой блок.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {SPEED_MATH_LEVELS.map((level, index) => {
                                const best = progress[level.level_id];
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
                                                    {level.hint} · {level.durationSec} с · цель {level.target}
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

export default SpeedMathGamePage;
