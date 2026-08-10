// src/pages/RainBracketGamePage.tsx
//
// Обвязка игры «Вилка дождя»: выбор сезона, прогресс с бэкенда и телеметрия.
// Сам игровой цикл — в RainBracketGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), bound_set/gauge_placed идут в неё, завершение
// закрывает сессию. Всё через общий api-инстанс — CSRF проставляется сам.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import RainBracketGame, { type BracketRunResult } from '../components/games/RainBracketGame';
import { RAIN_BRACKET_LEVELS } from '../games/rainBracket/levels';
import {
    getGameProgress, postGameEvents, upsertGameProgress,
    type GameEvent, type GameProgress,
} from '../api/studentApi';

const GAME_ID = 'rain_bracket' as const;

const now = () => new Date().toISOString();

const RainBracketGamePage = () => {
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
        const level = RAIN_BRACKET_LEVELS[index];
        sessionRef.current = undefined; // новая сессия на каждый заход
        setActiveIndex(index);
        emit([{
            event_type: 'level_start',
            payload: {
                level_id: level.level_id, tier: level.tier,
                segments: level.segments.length, extras: level.extras, par: level.par,
            },
            client_ts: now(),
        }]);
    };

    const activeLevel = activeIndex !== null ? RAIN_BRACKET_LEVELS[activeIndex] : null;

    const handleBound = (from: number, to: number, bound: 'low' | 'high', value: number) => {
        if (!activeLevel) return;
        emit([{
            event_type: 'bound_set',
            payload: { level_id: activeLevel.level_id, from, to, bound, value },
            client_ts: now(),
        }]);
    };

    const handleGauge = (hour: number, placed: boolean) => {
        if (!activeLevel) return;
        emit([{
            event_type: 'gauge_placed',
            payload: { level_id: activeLevel.level_id, hour, placed },
            client_ts: now(),
        }]);
    };

    const handleComplete = async (result: BracketRunResult) => {
        if (!activeLevel) return;
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        emit(
            [{
                event_type: 'level_complete',
                payload: {
                    level_id: activeLevel.level_id,
                    stars: result.stars,
                    width: result.width,
                    par: result.par,
                    extras: result.extras,
                    time_ms: result.timeMs,
                },
                client_ts: now(),
            }],
            true,
        );
        try {
            // Метрика уровня — ширина вилки: «меньше лучше», как ходы в остальных
            // играх, поэтому апсерт рекорда работает без изменений.
            const saved = await upsertGameProgress(
                GAME_ID, activeLevel.level_id, result.stars, result.width,
            );
            setProgress((prev) => ({ ...prev, [activeLevel.level_id]: saved }));
        } catch {
            /* прогресс не сохранился — рекорд просто не обновится */
        }
    };

    const handleRestart = () => {
        if (!activeLevel) return;
        emit([{ event_type: 'level_restart', payload: { level_id: activeLevel.level_id }, client_ts: now() }]);
    };

    const handleExit = (finished: boolean) => {
        if (!finished && activeLevel) {
            emit([{ event_type: 'level_abandon', payload: { level_id: activeLevel.level_id }, client_ts: now() }], true);
        }
        sessionRef.current = undefined;
        setActiveIndex(null);
    };

    const handleNextLevel = () => {
        if (activeIndex === null) return;
        const next = activeIndex + 1;
        if (next < RAIN_BRACKET_LEVELS.length) startLevel(next);
        else setActiveIndex(null);
    };

    return (
        <div className="min-h-screen bg-polar dark:bg-gray-900 transition-colors">
            <div className="max-w-4xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <>
                        <button
                            type="button"
                            onClick={() => handleExit(false)}
                            className="mb-3 text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors"
                        >
                            ← Ко всем сезонам
                        </button>
                        <RainBracketGame
                            key={`${activeLevel.level_id}-${activeIndex}`}
                            level={activeLevel}
                            bestStars={progress[activeLevel.level_id]?.best_stars}
                            hasNextLevel={activeIndex! < RAIN_BRACKET_LEVELS.length - 1}
                            onBound={handleBound}
                            onGauge={handleGauge}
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
