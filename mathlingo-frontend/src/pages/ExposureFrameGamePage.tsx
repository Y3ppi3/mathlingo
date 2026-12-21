// src/pages/ExposureFrameGamePage.tsx
//
// Обвязка «Выдержки»: выбор кадра, прогресс с бэкенда и телеметрия. Сам
// игровой цикл — в ExposureFrameGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию, move_made /
// level_complete / level_abandon идут в неё, завершение закрывает. Всё через
// общий api-инстанс, поэтому CSRF проставляется сам.
//
// game_id = 'exposure_frame'; метрика рекорда — длина выдержки в минутах
// (меньше лучше), она же считается паром уровня.
import { useNavigate } from 'react-router-dom';
import ExposureFrameGame from '../components/games/ExposureFrameGame';
import { EXPOSURE_LEVELS } from '../games/exposureFrame/levels';
import { formatUnits } from '../games/exposureFrame/frame';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const ExposureFrameGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('exposure_frame', EXPOSURE_LEVELS);

    const handleMove = () => {
        if (activeIndex === null) return;
        track('move_made', { op: 'edge' });
    };

    const handleComplete = async (result: {
        stars: 0 | 1 | 2 | 3; length: number; exposure2: number; inBand: boolean; timeMs: number;
    }) => {
        if (activeIndex === null) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        const metric = result.inBand ? result.length : undefined;
        await finishLevel({
            stars: result.stars,
            metric: metric,
            payload: { length: result.length, exposure2: result.exposure2, in_band: result.inBand, time_ms: result.timeMs },
        });
    };

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <ExposureFrameGame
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Выдержка</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Экспозиция кадра — это площадь под кривой яркости между открытием и закрытием затвора.
                            Попадите площадью в диапазон, и чем короче выдержка, тем лучше. Все кадры открыты.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {EXPOSURE_LEVELS.map((level, index) => {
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
                                                    Тир {level.tier} · цель {formatUnits(level.lo2)}…{formatUnits(level.hi2)}
                                                    {typeof best?.best_metric === 'number' && best.best_stars > 0
                                                        && ` · рекорд ${best.best_metric} мин`}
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

export default ExposureFrameGamePage;
