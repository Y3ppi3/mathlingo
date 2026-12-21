// src/pages/NumberLineGamePage.tsx
//
// Обвязка игры «Числовая прямая» (Ф4): выбор блока, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в NumberLineGame; здесь сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), move_made/level_complete/level_abandon идут в неё,
// завершение закрывает. Всё через общий api-инстанс — CSRF проставляется
// автоматически.
//
// game_id = 'number-line'; метрика рекорда — средний промах в сотых деления
// (меньше лучше).
//
// Navbar здесь не рендерим: App.tsx ставит его глобально.
import { useNavigate } from 'react-router-dom';
import NumberLineGame from '../components/games/NumberLineGame';
import { NUMBER_LINE_LEVELS } from '../games/numberLine/levels';
import { type RoundResult } from '../games/numberLine/engine';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const NumberLineGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('number-line', NUMBER_LINE_LEVELS);

    // Пишем каждый раунд с промахом и стороной: по разбору видно, какие числа
    // школьники ставят не туда (например, что −2,5 уезжает правее −2).
    const handleRound = (result: RoundResult) => {
        if (activeIndex === null) return;
        track('move_made', { label: result.question.label, value: result.question.value, guess: result.guess, error: Math.round(result.error * 1000) / 1000, grade: result.grade });
    };

    const handleComplete = async (result: { stars: 1 | 2 | 3; metric: number; timeMs: number }) => {
        if (activeIndex === null) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        await finishLevel({
            stars: result.stars,
            metric: result.metric,
            payload: { metric: result.metric, time_ms: result.timeMs },
        });
    };

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <NumberLineGame
                        key={activeLevel.level_id}
                        level={activeLevel}
                        bestStars={progress[activeLevel.level_id]?.best_stars}
                        bestMetric={progress[activeLevel.level_id]?.best_metric}
                        hasNextLevel={hasNextLevel}
                        onRound={handleRound}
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Числовая прямая</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Ставь число в его точку на прямой. Считать не нужно — нужно почувствовать, где оно живёт.
                            Выбирай любой блок — все открыты.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {NUMBER_LINE_LEVELS.map((level, index) => {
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
                                                    {level.hint} · {level.rounds} раундов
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

export default NumberLineGamePage;
