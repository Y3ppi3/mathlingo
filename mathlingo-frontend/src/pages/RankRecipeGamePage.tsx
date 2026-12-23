// src/pages/RankRecipeGamePage.tsx
//
// Обвязка игры «Рецепт ранга»: выбор рецепта, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в RankRecipeGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), ingredient_picked/level_complete идут в неё,
// завершение закрывает сессию. Всё через общий api-инстанс — CSRF
// проставляется автоматически.
import { useNavigate } from 'react-router-dom';
import RankRecipeGame, { type RecipeRunResult } from '../components/games/RankRecipeGame';
import { RANK_RECIPE_LEVELS } from '../games/rankRecipe/levels';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const RankRecipeGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, beginLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('rank_recipe', RANK_RECIPE_LEVELS, {
        startPayload: (level) => ({ tier: level.tier, dimension: level.dimension }),
        // Перед первым уровнем сессии — пробный раунд: заход открывается на поле.
        deferStart: () => true,
    });

    const handlePick = (accepted: boolean) => {
        if (!activeLevel) return;
        track('ingredient_picked', { accepted });
    };

    const handleComplete = async (result: RecipeRunResult) => {
        if (!activeLevel) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        await finishLevel({
            stars: result.stars,
            metric: result.misses,
            payload: { misses: result.misses, picks: result.picks, time_ms: result.timeMs },
        });
    };

    const handleRestart = () => {
        if (!activeLevel) return;
        track('level_restart');
    };

    return (
        <div className="min-h-screen bg-polar dark:bg-gray-900 transition-colors">
            <div className="max-w-4xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <RankRecipeGame
                        onBoardReady={beginLevel}
                        key={`${activeLevel.level_id}-${activeIndex}`}
                        level={activeLevel}
                        bestStars={progress[activeLevel.level_id]?.best_stars}
                        hasNextLevel={hasNextLevel}
                        onPick={handlePick}
                        onComplete={handleComplete}
                        onRestart={handleRestart}
                        onExit={exitLevel}
                        onNextLevel={nextLevel}
                    />
                ) : (
                    <>
                        <button
                            type="button"
                            onClick={() => goToCatalog(navigate)}
                            className="text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors"
                        >
                            ← Ко всем играм
                        </button>

                        <div className="card-soft mt-3 p-6">
                            <div className="brand-icon-badge mb-4">⚗️</div>
                            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white">Рецепт ранга</h1>
                            <p className="mt-2 text-gray-600 dark:text-gray-300">
                                Соберите зелье из ингредиентов, каждый из которых добавляет свою грань
                                вкуса. Смесь уже имеющегося новой сути не даёт. Все рецепты открыты.
                            </p>
                        </div>

                        <ul className="mt-5 space-y-3">
                            {RANK_RECIPE_LEVELS.map((level, index) => {
                                const best = progress[level.level_id];
                                return (
                                    <li key={level.level_id}>
                                        <button
                                            type="button"
                                            onClick={() => startLevel(index)}
                                            className="card-interactive w-full flex items-center justify-between gap-4 p-4 text-left"
                                        >
                                            <div>
                                                <div className="font-extrabold text-gray-900 dark:text-white">
                                                    {level.title}
                                                </div>
                                                <div className="mt-0.5 text-xs font-bold text-gray-400 dark:text-gray-500">
                                                    Тир {level.tier} · {level.dimension} граней вкуса ·{' '}
                                                    {level.ingredients.length} ингредиентов на полке
                                                </div>
                                            </div>
                                            <div className="text-bee text-sm font-bold shrink-0">
                                                {best && best.best_stars > 0 ? (
                                                    `${'★'.repeat(best.best_stars)}${'☆'.repeat(3 - best.best_stars)}`
                                                ) : (
                                                    <span className="text-gray-300 dark:text-gray-600">☆☆☆</span>
                                                )}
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

export default RankRecipeGamePage;
