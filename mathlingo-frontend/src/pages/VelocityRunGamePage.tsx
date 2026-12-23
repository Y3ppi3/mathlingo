// src/pages/VelocityRunGamePage.tsx
//
// Обвязка игры «Скорость на кончиках пальцев»: выбор маршрута, прогресс с
// бэкенда и телеметрия. Сам игровой цикл — в VelocityRunGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), speed_set/run_launched/level_complete идут в неё,
// завершение закрывает сессию. Всё через общий api-инстанс — CSRF
// проставляется автоматически.
import { useNavigate } from 'react-router-dom';
import VelocityRunGame, { type VelocityRunResult } from '../components/games/VelocityRunGame';
import { VELOCITY_RUN_LEVELS } from '../games/velocityRun/levels';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const VelocityRunGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel: activeTrack, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('velocity_run', VELOCITY_RUN_LEVELS, { startPayload: (level) => ({ tier: level.tier, segments: level.segments, par: level.par }) });

    const handleSpeedChange = (segment: number, speed: number) => {
        if (!activeTrack) return;
        track('speed_set', { segment, speed });
    };

    const handleLaunch = (passed: boolean) => {
        if (!activeTrack) return;
        track('run_launched', { passed });
    };

    const handleComplete = async (result: VelocityRunResult) => {
        if (!activeTrack) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        await finishLevel({
            stars: result.stars,
            metric: result.moves,
            payload: { moves: result.moves, par: result.par, launches: result.launches, time_ms: result.timeMs },
        });
    };

    const handleRestart = () => {
        if (!activeTrack) return;
        track('level_restart');
    };

    return (
        <div className="min-h-screen bg-polar dark:bg-gray-900 transition-colors">
            <div className="max-w-4xl mx-auto px-4 py-10 mt-16">
                {activeTrack ? (
                    <>
                        <button
                            type="button"
                            onClick={() => exitLevel(false)}
                            className="mb-3 text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors"
                        >
                            ← Ко всем маршрутам
                        </button>
                        <VelocityRunGame
                            key={`${activeTrack.level_id}-${activeIndex}`}
                            track={activeTrack}
                            bestStars={progress[activeTrack.level_id]?.best_stars}
                            hasNextLevel={hasNextLevel}
                            onSpeedChange={handleSpeedChange}
                            onLaunch={handleLaunch}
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
                            <div className="brand-icon-badge mb-4">🛵</div>
                            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white">
                                Скорость на кончиках пальцев
                            </h1>
                            <p className="mt-2 text-gray-600 dark:text-gray-300">
                                Задайте курьеру скорость на каждую секунду маршрута — и посмотрите,
                                какой график пути из этого получится. Наклон графика и есть
                                скорость. Все маршруты открыты.
                            </p>
                        </div>

                        <ul className="mt-5 space-y-3">
                            {VELOCITY_RUN_LEVELS.map((track, index) => {
                                const best = progress[track.level_id];
                                return (
                                    <li key={track.level_id}>
                                        <button
                                            type="button"
                                            onClick={() => startLevel(index)}
                                            className="card-interactive w-full flex items-center justify-between gap-4 p-4 text-left"
                                        >
                                            <div className="min-w-0">
                                                <div className="font-extrabold text-gray-900 dark:text-white">
                                                    {track.title}
                                                </div>
                                                <div className="mt-0.5 text-xs font-bold text-gray-400 dark:text-gray-500">
                                                    Тир {track.tier} · {track.segments} секунд ·{' '}
                                                    {track.radars.length + track.checkpoints.length + track.smooth.length + 1} условий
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

export default VelocityRunGamePage;
