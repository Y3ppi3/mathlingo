// src/pages/BreachEchelonGamePage.tsx
//
// Обвязка игры «Взлом: Эшелон»: выбор уровня, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в BreachEchelonGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), move_made/scan_used/level_complete идут в неё,
// завершение закрывает сессию. Всё через общий api-инстанс — CSRF
// проставляется автоматически, поэтому события не теряются на 403.
import { useNavigate } from 'react-router-dom';
import BreachEchelonGame, { type BreachRunResult } from '../components/games/BreachEchelonGame';
import { BREACH_LEVELS } from '../games/breachEchelon/levels';
import type { RowOp } from '../games/matrix/rowOps';
import { useGameLevels } from '../hooks/useGameLevels';
import { goToCatalog } from '../utils/catalogReturn';

const BreachEchelonGamePage = () => {
    const navigate = useNavigate();

    // Прогресс, сессия телеметрии и переходы между уровнями — общие для
    // всех внутренних игр, см. hooks/useGameLevels.
    const {
        progress, activeIndex, activeLevel, hasNextLevel,
        startLevel, finishLevel, exitLevel, nextLevel, track,
    } = useGameLevels('breach_echelon', BREACH_LEVELS, { startPayload: (level) => ({ tier: level.tier }) });

    const handleMove = (op: RowOp) => {
        if (!activeLevel) return;
        track('move_made', { op: op.kind });
    };

    const handleScan = () => {
        if (!activeLevel) return;
        track('scan_used');
    };

    const handleComplete = async (result: BreachRunResult) => {
        if (!activeLevel) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        await finishLevel({
            stars: result.stars,
            metric: result.moves,
            payload: { score: result.score, moves: result.moves, daemons: result.daemonsCompleted, time_ms: result.timeMs },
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
                    <BreachEchelonGame
                        key={`${activeLevel.level_id}-${activeIndex}`}
                        level={activeLevel}
                        bestStars={progress[activeLevel.level_id]?.best_stars}
                        hasNextLevel={hasNextLevel}
                        onMove={handleMove}
                        onScan={handleScan}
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
                            <div className="brand-icon-badge mb-4">🔓</div>
                            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white">Взлом: Эшелон</h1>
                            <p className="mt-2 text-gray-600 dark:text-gray-300">
                                Ограниченный буфер операций над строками и несколько целей сразу.
                                Порядок ходов решает всё. Все уровни открыты.
                            </p>
                        </div>

                        <ul className="mt-5 space-y-3">
                            {BREACH_LEVELS.map((level, index) => {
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
                                                    Тир {level.tier} · буфер {level.bufferLimit} ·{' '}
                                                    {level.daemons.map((d) => d.title).join(' + ')}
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

export default BreachEchelonGamePage;
