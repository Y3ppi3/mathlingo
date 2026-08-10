// src/pages/GrowthGardenGamePage.tsx
//
// Обвязка игры «Сад скоростей роста»: выбор грядки, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в GrowthGardenGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), fertilizer_bet/level_complete идут в неё, завершение
// закрывает сессию. Всё через общий api-инстанс — CSRF проставляется сам.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import GrowthGardenGame, { type GardenRunResult } from '../components/games/GrowthGardenGame';
import { GROWTH_GARDEN_LEVELS } from '../games/growthGarden/levels';
import {
    getGameProgress, postGameEvents, upsertGameProgress,
    type GameEvent, type GameProgress,
} from '../api/studentApi';

const GAME_ID = 'growth_garden' as const;

const now = () => new Date().toISOString();

const GrowthGardenGamePage = () => {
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
        const level = GROWTH_GARDEN_LEVELS[index];
        sessionRef.current = undefined; // новая сессия на каждый заход
        setActiveIndex(index);
        emit([{
            event_type: 'level_start',
            payload: {
                level_id: level.level_id, tier: level.tier,
                plants: level.plants.length, window: level.window,
            },
            client_ts: now(),
        }]);
    };

    const activeLevel = activeIndex !== null ? GROWTH_GARDEN_LEVELS[activeIndex] : null;

    const handleBet = (plantId: string, day: number) => {
        if (!activeLevel) return;
        emit([{
            event_type: 'fertilizer_bet',
            payload: { level_id: activeLevel.level_id, plant_id: plantId, day },
            client_ts: now(),
        }]);
    };

    const handleComplete = async (result: GardenRunResult) => {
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
                    deviation: result.deviation,
                    plants: result.plants,
                    time_ms: result.timeMs,
                },
                client_ts: now(),
            }],
            true,
        );
        try {
            // Метрика уровня — суммарный промах в днях: «меньше лучше», как ходы
            // в остальных играх, поэтому апсерт рекорда работает без изменений.
            const saved = await upsertGameProgress(
                GAME_ID, activeLevel.level_id, result.stars, result.deviation,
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
        if (next < GROWTH_GARDEN_LEVELS.length) startLevel(next);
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
                            ← Ко всем грядкам
                        </button>
                        <GrowthGardenGame
                            key={`${activeLevel.level_id}-${activeIndex}`}
                            level={activeLevel}
                            bestStars={progress[activeLevel.level_id]?.best_stars}
                            hasNextLevel={activeIndex! < GROWTH_GARDEN_LEVELS.length - 1}
                            onBet={handleBet}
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
                            <div className="brand-icon-badge mb-4">🌱</div>
                            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white">
                                Сад скоростей роста
                            </h1>
                            <p className="mt-2 text-gray-600 dark:text-gray-300">
                                Растение разгоняется, а потом упирается в свой потолок. Поставьте
                                удобрение на тот день, когда рост будет самым быстрым. Все грядки
                                открыты.
                            </p>
                        </div>

                        <ul className="mt-5 space-y-3">
                            {GROWTH_GARDEN_LEVELS.map((level, index) => {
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
                                                    {level.plants.map((p) => p.emoji).join(' ')} {level.title}
                                                </div>
                                                <div className="mt-0.5 text-xs font-bold text-gray-400 dark:text-gray-500">
                                                    Тир {level.tier} · {level.plants.length}{' '}
                                                    {level.plants.length === 1 ? 'растение' : 'растения'} ·{' '}
                                                    видно {level.window} из {level.totalDays} дней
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

export default GrowthGardenGamePage;
