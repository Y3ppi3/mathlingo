// src/pages/ConvergenceSolitaireGamePage.tsx
//
// Обвязка игры «Раскладка сходимости»: выбор раскладки, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в ConvergenceSolitaireGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), deal_answered идут в неё, завершение закрывает
// сессию. Всё через общий api-инстанс — CSRF проставляется сам.
import { useNavigate } from 'react-router-dom';
import ConvergenceSolitaireGame, { type SolitaireRunResult } from '../components/games/ConvergenceSolitaireGame';
import { CONVERGENCE_SOLITAIRE_LEVELS } from '../games/convergenceSolitaire/levels';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const ConvergenceSolitaireGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('convergence_solitaire', CONVERGENCE_SOLITAIRE_LEVELS, { startPayload: (level) => ({ tier: level.tier, deals: level.deals.length, pars: level.deals.map((deal) => deal.par) }) });

    const handleAnswer = (deckId: string, verdict: string, opened: number) => {
        if (!activeLevel) return;
        track('deal_answered', { deck: deckId, verdict, opened });
    };

    const handleComplete = async (result: SolitaireRunResult) => {
        if (!activeLevel) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        await finishLevel({
            stars: result.stars,
            metric: result.deviation,
            payload: { deviation: result.deviation, deals: result.deals, time_ms: result.timeMs },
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
                    <>
                        <button
                            type="button"
                            onClick={() => exitLevel(false)}
                            className="mb-3 text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors"
                        >
                            ← Ко всем раскладкам
                        </button>
                        <ConvergenceSolitaireGame
                            key={`${activeLevel.level_id}-${activeIndex}`}
                            level={activeLevel}
                            bestStars={progress[activeLevel.level_id]?.best_stars}
                            hasNextLevel={hasNextLevel}
                            onAnswer={handleAnswer}
                            onComplete={handleComplete}
                            onRestart={handleRestart}
                            onExit={exitLevel}
                            onNextLevel={nextLevel}
                        />
                    </>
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
                            <div className="brand-icon-badge mb-4">🃏</div>
                            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white">
                                Раскладка сходимости
                            </h1>
                            <p className="mt-2 text-gray-600 dark:text-gray-300">
                                Открывайте карты по одной и скажите, сходится сумма или растёт
                                без остановки. Три звезды — ровно на той карте, где ответ
                                становится определённым. Все раскладки открыты.
                            </p>
                        </div>

                        <ul className="mt-5 space-y-3">
                            {CONVERGENCE_SOLITAIRE_LEVELS.map((level, index) => {
                                const best = progress[level.level_id];
                                return (
                                    <li key={level.level_id}>
                                        <button
                                            type="button"
                                            onClick={() => startLevel(index)}
                                            className="card-interactive w-full flex items-center justify-between gap-4 p-4 text-left"
                                        >
                                            <div className="min-w-0">
                                                <div className="font-extrabold text-gray-900 dark:text-white">
                                                    🃏 {level.title}
                                                </div>
                                                <div className="mt-0.5 text-xs font-bold text-gray-400 dark:text-gray-500">
                                                    Тир {level.tier} · раздач {level.deals.length} ·{' '}
                                                    {level.showAmbiguityHint ? 'с подсказками' : 'без подсказок'}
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

export default ConvergenceSolitaireGamePage;
