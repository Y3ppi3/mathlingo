// src/pages/TangentBeatGamePage.tsx
//
// Обвязка «Тангенса на бите»: выбор чарта, прогресс с бэкенда и телеметрия.
// Сам игровой цикл — в TangentBeatGame; здесь только сеть.
//
// game_id = 'tangent_beat'; метрика рекорда — число промахов (меньше лучше,
// 0 = весь чарт разобран верно).
import { useNavigate } from 'react-router-dom';
import TangentBeatGame from '../components/games/TangentBeatGame';
import { BEAT_CHARTS } from '../games/tangentBeat/levels';
import { missesPhrase } from '../games/tangentBeat/chart';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const TangentBeatGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, beginLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('tangent_beat', BEAT_CHARTS, {
        // Перед «Первым чартом» — пробный бит: заход открывается на поле.
        deferStart: () => true,
    });

    const handleMove = () => {
        if (activeIndex === null) return;
        track('move_made', { op: 'mark' });
    };

    const handleComplete = async (result: {
        stars: 0 | 1 | 2 | 3; hits: number; total: number; timeMs: number;
    }) => {
        if (activeIndex === null) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        const misses = result.total - result.hits;
        await finishLevel({
            stars: result.stars,
            metric: misses,
            payload: { hits: result.hits, total: result.total, time_ms: result.timeMs },
        });
    };

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <TangentBeatGame
                        onBoardReady={beginLevel}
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Тангенс на бите</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            На каждый бит приходится своя точка графика: скажите, какой там наклон. А иногда
                            касательной в точке нет вовсе — слева и справа график идёт по-разному.
                        </p>

                        <ul className="mt-6 space-y-3">
                            {BEAT_CHARTS.map((level, index) => {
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
                                                    Тир {level.tier} · битов {level.beats.length} · {level.bpm} уд/мин
                                                    {typeof best?.best_metric === 'number' && (best.best_stars ?? 0) > 0
                                                        && (best.best_metric === 0
                                                            ? ' · без промахов'
                                                            : ` · лучшее — ${missesPhrase(best.best_metric)}`)}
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

export default TangentBeatGamePage;
