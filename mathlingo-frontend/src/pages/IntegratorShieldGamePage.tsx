// src/pages/IntegratorShieldGamePage.tsx
//
// Обвязка игры «Щит интегратора»: выбор волны, прогресс с бэкенда и телеметрия.
// Сам игровой цикл — в IntegratorShieldGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), tiles_placed идут в неё, завершение закрывает сессию.
// Всё через общий api-инстанс — CSRF проставляется сам.
import { useNavigate } from 'react-router-dom';
import IntegratorShieldGame, { type ShieldRunResult } from '../components/games/IntegratorShieldGame';
import { INTEGRATOR_SHIELD_LEVELS } from '../games/integratorShield/levels';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const IntegratorShieldGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('integrator_shield', INTEGRATOR_SHIELD_LEVELS, { startPayload: (level) => ({ tier: level.tier, minutes: level.minutes, hits: level.hits.length, capacity: level.capacity, par: level.par }) });

    const handlePlace = (minute: number, count: number) => {
        if (!activeLevel) return;
        track('tiles_placed', { minute, count });
    };

    const handleComplete = async (result: ShieldRunResult) => {
        if (!activeLevel) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        await finishLevel({
            stars: result.stars,
            metric: result.used,
            payload: { used: result.used, par: result.par, overflow: result.overflow, time_ms: result.timeMs },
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
                            ← Ко всем волнам
                        </button>
                        <IntegratorShieldGame
                            key={`${activeLevel.level_id}-${activeIndex}`}
                            level={activeLevel}
                            bestStars={progress[activeLevel.level_id]?.best_stars}
                            hasNextLevel={hasNextLevel}
                            onPlace={handlePlace}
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
                            <div className="brand-icon-badge mb-4">🛡️</div>
                            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white">
                                Щит интегратора
                            </h1>
                            <p className="mt-2 text-gray-600 dark:text-gray-300">
                                Разложите плитки заряда по минутам так, чтобы к каждому удару
                                в накопителе хватало запаса — и потратьте на это как можно
                                меньше. Все волны открыты.
                            </p>
                        </div>

                        <ul className="mt-5 space-y-3">
                            {INTEGRATOR_SHIELD_LEVELS.map((level, index) => {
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
                                                    🛡️ {level.title}
                                                </div>
                                                <div className="mt-0.5 text-xs font-bold text-gray-400 dark:text-gray-500">
                                                    Тир {level.tier} · {level.minutes} мин ·{' '}
                                                    ударов {level.hits.length} · накопитель {level.capacity}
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

export default IntegratorShieldGamePage;
