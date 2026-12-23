// src/pages/BrakeLineGamePage.tsx
//
// Обвязка «Тормози по касательной»: выбор трассы, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в BrakeLineGame; здесь только сеть.
//
// game_id = 'brake_line'; метрика рекорда — сумма скоростей. ВНИМАНИЕ: здесь
// «больше = лучше», в отличие от остальных игр. Бэкенд хранит лучший результат
// как МИНИМУМ метрики при равных звёздах, поэтому шлём отставание от пара
// (par − score): ноль означает идеальный заезд, и «меньше = лучше» снова верно.
import { useNavigate } from 'react-router-dom';
import BrakeLineGame from '../components/games/BrakeLineGame';
import { BRAKE_TRACKS } from '../games/brakeLine/levels';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const BrakeLineGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, beginLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('brake_line', BRAKE_TRACKS, {
        // Перед «Одной шпилькой» — пробный пример: заход открывается на поле.
        deferStart: () => true,
    });

    const handleMove = () => {
        if (activeIndex === null) return;
        track('move_made', { op: 'speed' });
    };

    const handleComplete = async (result: {
        stars: 0 | 1 | 2 | 3; score: number; clean: boolean; timeMs: number;
    }) => {
        if (activeIndex === null) return;
        const level = BRAKE_TRACKS[activeIndex];
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        const metric = result.clean ? Math.max(0, level.par - result.score) : undefined;
        await finishLevel({
            stars: result.stars,
            metric: metric,
            payload: { score: result.score, par: level.par, clean: result.clean, time_ms: result.timeMs },
        });
    };

    // В компонент отдаём рекорд как сумму скоростей — так его читает игрок.
    const bestScore = activeLevel && typeof progress[activeLevel.level_id]?.best_metric === 'number'
        ? activeLevel.par - progress[activeLevel.level_id]!.best_metric!
        : null;

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <BrakeLineGame
                        onBoardReady={beginLevel}
                        key={activeLevel.level_id}
                        level={activeLevel}
                        bestMetric={bestScore}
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Тормози по касательной</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Крутизна поворота задаёт предел скорости, а тормоз ограничен — значит, сбрасывать надо
                            заранее. Составьте план скорости по участкам и проедьте трассу как можно быстрее.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {BRAKE_TRACKS.map((level, index) => {
                                const best = progress[level.level_id];
                                const score = typeof best?.best_metric === 'number'
                                    ? level.par - best.best_metric : null;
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
                                                    Тир {level.tier} · участков {level.segments} · лучшее {level.par}
                                                    {score !== null && (best?.best_stars ?? 0) > 0 && ` · рекорд ${score}`}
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

export default BrakeLineGamePage;
