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
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ExposureFrameGame from '../components/games/ExposureFrameGame';
import { EXPOSURE_LEVELS } from '../games/exposureFrame/levels';
import { formatUnits } from '../games/exposureFrame/frame';
import {
    getGameProgress, postGameEvents, upsertGameProgress,
    type GameEvent, type GameProgress,
} from '../api/studentApi';

const GAME_ID = 'exposure_frame' as const;

const ExposureFrameGamePage = () => {
    const navigate = useNavigate();

    const [progress, setProgress] = useState<Record<string, GameProgress>>({});
    const [activeIndex, setActiveIndex] = useState<number | null>(null);
    const sessionRef = useRef<number | undefined>(undefined);

    const loadProgress = useCallback(async () => {
        try {
            const rows = await getGameProgress(GAME_ID);
            setProgress(Object.fromEntries(rows.map((p) => [p.level_id, p])));
        } catch {
            // Прогресс не критичен для игры — молча продолжаем без рекордов.
        }
    }, []);

    useEffect(() => {
        loadProgress();
    }, [loadProgress]);

    const emit = useCallback(async (events: GameEvent[], endSession = false) => {
        try {
            const result = await postGameEvents({
                game_id: GAME_ID,
                session_id: sessionRef.current,
                events,
                end_session: endSession,
            });
            sessionRef.current = result.session_id;
        } catch {
            /* нет сети/403 — телеметрия best-effort */
        }
    }, []);

    const startLevel = (index: number) => {
        const level = EXPOSURE_LEVELS[index];
        sessionRef.current = undefined; // новая сессия на каждый заход
        setActiveIndex(index);
        emit([{ event_type: 'level_start', payload: { level_id: level.level_id }, client_ts: new Date().toISOString() }]);
    };

    const handleMove = () => {
        if (activeIndex === null) return;
        const level = EXPOSURE_LEVELS[activeIndex];
        emit([{ event_type: 'move_made', payload: { level_id: level.level_id, op: 'edge' }, client_ts: new Date().toISOString() }]);
    };

    const handleComplete = async (result: {
        stars: 0 | 1 | 2 | 3; length: number; exposure2: number; inBand: boolean; timeMs: number;
    }) => {
        if (activeIndex === null) return;
        const level = EXPOSURE_LEVELS[activeIndex];
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        emit(
            [{
                event_type: 'level_complete',
                payload: {
                    level_id: level.level_id, stars: result.stars, length: result.length,
                    exposure2: result.exposure2, in_band: result.inBand, time_ms: result.timeMs,
                },
                client_ts: new Date().toISOString(),
            }],
            true,
        );
        try {
            // Метрика рекорда — длина выдержки (меньше = лучше). За испорченный
            // кадр метрику не шлём вовсе: «рекорд 10 мин» у того, кто ни разу
            // не попал в диапазон, — это не рекорд, а путаница.
            const metric = result.inBand ? result.length : undefined;
            const saved = await upsertGameProgress(GAME_ID, level.level_id, result.stars, metric);
            setProgress((prev) => ({ ...prev, [level.level_id]: saved }));
        } catch {
            /* прогресс не сохранился — рекорд просто не обновится */
        }
    };

    const handleExit = (solved: boolean) => {
        if (!solved && activeIndex !== null) {
            const level = EXPOSURE_LEVELS[activeIndex];
            emit([{ event_type: 'level_abandon', payload: { level_id: level.level_id }, client_ts: new Date().toISOString() }], true);
        }
        sessionRef.current = undefined;
        setActiveIndex(null);
    };

    const handleNextLevel = () => {
        if (activeIndex === null) return;
        const next = activeIndex + 1;
        if (next < EXPOSURE_LEVELS.length) startLevel(next);
        else setActiveIndex(null);
    };

    const activeLevel = activeIndex !== null ? EXPOSURE_LEVELS[activeIndex] : null;

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <ExposureFrameGame
                        key={activeLevel.level_id}
                        level={activeLevel}
                        bestMetric={progress[activeLevel.level_id]?.best_metric}
                        bestStars={progress[activeLevel.level_id]?.best_stars}
                        hasNextLevel={activeIndex! < EXPOSURE_LEVELS.length - 1}
                        onMove={handleMove}
                        onComplete={handleComplete}
                        onExit={handleExit}
                        onNextLevel={handleNextLevel}
                    />
                ) : (
                    <>
                        <button
                            type="button"
                            onClick={() => navigate('/games')}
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
