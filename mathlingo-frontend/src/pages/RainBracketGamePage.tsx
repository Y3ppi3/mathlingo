// src/pages/RainBracketGamePage.tsx
//
// Обвязка игры «Вилка дождя»: выбор сезона, прогресс с бэкенда и телеметрия.
// Сам игровой цикл — в RainBracketGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), bound_set/gauge_placed идут в неё, завершение
// закрывает сессию. Всё через общий api-инстанс — CSRF проставляется сам.
import { useNavigate } from 'react-router-dom';
import RainBracketGame, { type BracketRunResult } from '../components/games/RainBracketGame';
import { RAIN_BRACKET_LEVELS } from '../games/rainBracket/levels';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const RainBracketGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('rain_bracket', RAIN_BRACKET_LEVELS, { startPayload: (level) => ({ tier: level.tier, segments: level.segments.length, extras: level.extras, par: level.par }) });

    const handleBound = (from: number, to: number, bound: 'low' | 'high', value: number) => {
        if (!activeLevel) return;
        track('bound_set', { from, to, bound, value });
    };

    const handleGauge = (hour: number, placed: boolean) => {
        if (!activeLevel) return;
        track('gauge_placed', { hour, placed });
    };

    const handleComplete = async (result: BracketRunResult) => {
        if (!activeLevel) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        await finishLevel({
            stars: result.stars,
            metric: result.width,
            payload: { width: result.width, par: result.par, extras: result.extras, time_ms: result.timeMs },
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
                            ← Ко всем сезонам
                        </button>
                        <RainBracketGame
                            key={`${activeLevel.level_id}-${activeIndex}`}
                            level={activeLevel}
                            bestStars={progress[activeLevel.level_id]?.best_stars}
                            hasNextLevel={hasNextLevel}
                            onBound={handleBound}
                            onGauge={handleGauge}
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
                            <div className="brand-icon-badge mb-4">🌧️</div>
                            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white">
                                Вилка дождя
                            </h1>
                            <p className="mt-2 text-gray-600 dark:text-gray-300">
                                Замеров мало, а осадки за сезон назвать надо. Постройте две
                                суммы — заведомо меньшую и заведомо большую — и сведите их как
                                можно ближе. Все сезоны открыты.
                            </p>
                        </div>

                        <ul className="mt-5 space-y-3">
                            {RAIN_BRACKET_LEVELS.map((level, index) => {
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
                                                    🌧️ {level.title}
                                                </div>
                                                <div className="mt-0.5 text-xs font-bold text-gray-400 dark:text-gray-500">
                                                    Тир {level.tier} · {level.segments.length} участков ·{' '}
                                                    {level.extras > 0
                                                        ? `свободных дождемеров ${level.extras}`
                                                        : 'без запасных дождемеров'}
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

export default RainBracketGamePage;
