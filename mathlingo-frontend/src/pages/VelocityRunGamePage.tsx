// src/pages/VelocityRunGamePage.tsx
//
// Обвязка игры «Скорость на кончиках пальцев»: выбор маршрута, прогресс с
// бэкенда и телеметрия. Сам игровой цикл — в VelocityRunGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), speed_set/run_launched/level_complete идут в неё,
// завершение закрывает сессию. Всё через общий api-инстанс — CSRF
// проставляется автоматически.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import VelocityRunGame, { type VelocityRunResult } from '../components/games/VelocityRunGame';
import { VELOCITY_RUN_LEVELS } from '../games/velocityRun/levels';
import {
    getGameProgress, postGameEvents, upsertGameProgress,
    type GameEvent, type GameProgress,
} from '../api/studentApi';

const GAME_ID = 'velocity_run' as const;

const now = () => new Date().toISOString();

const VelocityRunGamePage = () => {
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
        const track = VELOCITY_RUN_LEVELS[index];
        sessionRef.current = undefined; // новая сессия на каждый заход
        setActiveIndex(index);
        emit([{
            event_type: 'level_start',
            payload: { level_id: track.level_id, tier: track.tier, segments: track.segments, par: track.par },
            client_ts: now(),
        }]);
    };

    const activeTrack = activeIndex !== null ? VELOCITY_RUN_LEVELS[activeIndex] : null;

    const handleSpeedChange = (segment: number, speed: number) => {
        if (!activeTrack) return;
        emit([{
            event_type: 'speed_set',
            payload: { level_id: activeTrack.level_id, segment, speed },
            client_ts: now(),
        }]);
    };

    const handleLaunch = (passed: boolean) => {
        if (!activeTrack) return;
        emit([{
            event_type: 'run_launched',
            payload: { level_id: activeTrack.level_id, passed },
            client_ts: now(),
        }]);
    };

    const handleComplete = async (result: VelocityRunResult) => {
        if (!activeTrack) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        emit(
            [{
                event_type: 'level_complete',
                payload: {
                    level_id: activeTrack.level_id,
                    stars: result.stars,
                    moves: result.moves,
                    par: result.par,
                    launches: result.launches,
                    time_ms: result.timeMs,
                },
                client_ts: now(),
            }],
            true,
        );
        try {
            // Метрика уровня — ходы: «меньше = лучше», как в остальных играх,
            // поэтому апсерт рекорда работает без изменений.
            const saved = await upsertGameProgress(GAME_ID, activeTrack.level_id, result.stars, result.moves);
            setProgress((prev) => ({ ...prev, [activeTrack.level_id]: saved }));
        } catch {
            /* прогресс не сохранился — рекорд просто не обновится */
        }
    };

    const handleRestart = () => {
        if (!activeTrack) return;
        emit([{ event_type: 'level_restart', payload: { level_id: activeTrack.level_id }, client_ts: now() }]);
    };

    const handleExit = (finished: boolean) => {
        if (!finished && activeTrack) {
            emit([{ event_type: 'level_abandon', payload: { level_id: activeTrack.level_id }, client_ts: now() }], true);
        }
        sessionRef.current = undefined;
        setActiveIndex(null);
    };

    const handleNextLevel = () => {
        if (activeIndex === null) return;
        const next = activeIndex + 1;
        if (next < VELOCITY_RUN_LEVELS.length) startLevel(next);
        else setActiveIndex(null);
    };

    return (
        <div className="min-h-screen bg-polar dark:bg-gray-900 transition-colors">
            <div className="max-w-4xl mx-auto px-4 py-10 mt-16">
                {activeTrack ? (
                    <>
                        <button
                            type="button"
                            onClick={() => handleExit(false)}
                            className="mb-3 text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors"
                        >
                            ← Ко всем маршрутам
                        </button>
                        <VelocityRunGame
                            key={`${activeTrack.level_id}-${activeIndex}`}
                            track={activeTrack}
                            bestStars={progress[activeTrack.level_id]?.best_stars}
                            hasNextLevel={activeIndex! < VELOCITY_RUN_LEVELS.length - 1}
                            onSpeedChange={handleSpeedChange}
                            onLaunch={handleLaunch}
                            onComplete={handleComplete}
                            onRestart={handleRestart}
                            onExit={handleExit}
                            onNextLevel={handleNextLevel}
                        />
                    </>
                ) : (
                    <>
                        <button
                            type="button"
                            onClick={() => navigate('/games')}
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
