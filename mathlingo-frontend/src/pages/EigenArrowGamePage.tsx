// src/pages/EigenArrowGamePage.tsx
//
// Обвязка игры «Стрелка Судьбы» (Фаза 4): выбор уровня, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в EigenArrowGame; здесь сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), move_made(op:tick)/level_complete/level_abandon идут
// в неё, завершение закрывает сессию. Всё через общий api-инстанс — CSRF
// проставляется автоматически, поэтому очки/события не теряются на 403.
//
// game_id = 'eigen_arrow'; метрика рекорда — число подсмотренных тиков (меньше
// лучше), как у «гольфа» игры A метрика — число ходов.
//
// У игры два режима, и это ОДНА игра, а не две: «Прицел судьбы» (уровни ea-*)
// и «Приговор» (уровни ef-*, тиры 3–4 роадмапа «Собственные частоты» — матрицы,
// у которых судьбы нет). Общие здесь game_id, телеметрия и таблица прогресса;
// различаются вопрос игроку, компонент и смысл метрики: у ef-* рекорд — промах
// уточнения в градусах. Метрика хранится на (пользователь, игра, уровень),
// поэтому разный смысл по уровням ничего не смешивает.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import EigenArrowGame from '../components/games/EigenArrowGame';
import EigenFateGame from '../components/games/EigenFateGame';
import { EIGEN_ARROW_LEVELS } from '../games/eigenArrow/levels';
import { EIGEN_FATE_LEVELS } from '../games/eigenArrow/fateLevels';
import {
    getGameProgress, postGameEvents, upsertGameProgress,
    type GameEvent, type GameProgress,
} from '../api/studentApi';

const GAME_ID = 'eigen_arrow' as const;

// Сквозной список: индекс активного уровня один на оба режима, поэтому
// «следующий уровень» перетекает из «Прицела» в «Приговор» без развилок.
const AIM_COUNT = EIGEN_ARROW_LEVELS.length;
const TOTAL = AIM_COUNT + EIGEN_FATE_LEVELS.length;
const levelIdAt = (index: number): string =>
    index < AIM_COUNT
        ? EIGEN_ARROW_LEVELS[index].level_id
        : EIGEN_FATE_LEVELS[index - AIM_COUNT].level_id;

const EigenArrowGamePage = () => {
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

    // Единая точка отправки телеметрии. Держит session_id между батчами;
    // телеметрия никогда не роняет геймплей (ошибки глотаются).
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
        sessionRef.current = undefined; // новая сессия на каждый заход
        setActiveIndex(index);
        emit([{ event_type: 'level_start', payload: { level_id: levelIdAt(index) }, client_ts: new Date().toISOString() }]);
    };

    const handleTick = () => {
        if (activeIndex === null) return;
        emit([{ event_type: 'move_made', payload: { level_id: levelIdAt(activeIndex), op: 'tick' }, client_ts: new Date().toISOString() }]);
    };

    // Завершение общее для обоих режимов: разница только в полезной нагрузке
    // события и в смысле метрики, а сохранение прогресса одинаковое.
    const finishLevel = async (
        levelId: string, stars: number, metric: number, payload: Record<string, unknown>,
    ) => {
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        emit(
            [{
                event_type: 'level_complete',
                payload: { level_id: levelId, stars, ...payload },
                client_ts: new Date().toISOString(),
            }],
            true,
        );
        try {
            const saved = await upsertGameProgress(GAME_ID, levelId, stars, metric);
            setProgress((prev) => ({ ...prev, [levelId]: saved }));
        } catch {
            /* прогресс не сохранился — рекорд просто не обновится */
        }
    };

    const handleComplete = async (result: { ticks: number; stars: 1 | 2 | 3; errorDeg: number; timeMs: number }) => {
        if (activeIndex === null) return;
        // Метрика рекорда — число подсмотренных тиков (меньше = лучше).
        await finishLevel(levelIdAt(activeIndex), result.stars, result.ticks, {
            ticks: result.ticks, error_deg: result.errorDeg, time_ms: result.timeMs,
        });
    };

    const handleVerdict = (kind: string) => {
        if (activeIndex === null) return;
        emit([{
            event_type: 'move_made',
            payload: { level_id: levelIdAt(activeIndex), op: 'verdict', kind },
            client_ts: new Date().toISOString(),
        }]);
    };

    const handleFateComplete = async (
        result: { stars: 0 | 1 | 2 | 3; errorDeg: number; correct: boolean; timeMs: number },
    ) => {
        if (activeIndex === null) return;
        // Метрика рекорда — промах уточнения в градусах (меньше = лучше).
        await finishLevel(levelIdAt(activeIndex), result.stars, Math.round(result.errorDeg), {
            error_deg: result.errorDeg, verdict_correct: result.correct, time_ms: result.timeMs,
        });
    };

    const handleExit = (solved: boolean) => {
        if (!solved && activeIndex !== null) {
            emit([{ event_type: 'level_abandon', payload: { level_id: levelIdAt(activeIndex) }, client_ts: new Date().toISOString() }], true);
        }
        sessionRef.current = undefined;
        setActiveIndex(null);
    };

    const handleNextLevel = () => {
        if (activeIndex === null) return;
        const next = activeIndex + 1;
        if (next < TOTAL) {
            startLevel(next);
        } else {
            setActiveIndex(null);
        }
    };

    const aimLevel = activeIndex !== null && activeIndex < AIM_COUNT
        ? EIGEN_ARROW_LEVELS[activeIndex] : null;
    const fateLevel = activeIndex !== null && activeIndex >= AIM_COUNT
        ? EIGEN_FATE_LEVELS[activeIndex - AIM_COUNT] : null;

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                {aimLevel ? (
                    <EigenArrowGame
                        key={aimLevel.level_id}
                        level={aimLevel}
                        bestStars={progress[aimLevel.level_id]?.best_stars}
                        bestMetric={progress[aimLevel.level_id]?.best_metric}
                        hasNextLevel={activeIndex! < TOTAL - 1}
                        onTick={handleTick}
                        onComplete={handleComplete}
                        onExit={handleExit}
                        onNextLevel={handleNextLevel}
                    />
                ) : fateLevel ? (
                    <EigenFateGame
                        key={fateLevel.level_id}
                        level={fateLevel}
                        bestMetric={progress[fateLevel.level_id]?.best_metric}
                        hasNextLevel={activeIndex! < TOTAL - 1}
                        onVerdict={handleVerdict}
                        onComplete={handleFateComplete}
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
                        <h1 className="mt-3 text-2xl font-semibold text-gray-900 dark:text-white">Стрелка Судьбы</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            Предскажите, куда укажет стрелка после многократного умножения на матрицу — к главному
                            собственному вектору. А во втором разделе судьбы может не оказаться вовсе.
                            Выберите уровень — все открыты.
                        </p>

                        <h2 className="mt-8 text-sm font-bold uppercase tracking-wide text-gray-400 dark:text-gray-500">
                            Прицел судьбы
                        </h2>
                        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                            Матрицы, у которых судьба есть: назовите линию, к которой стрелка придёт.
                        </p>

                        <ul className="mt-4 space-y-3">
                            {EIGEN_ARROW_LEVELS.map((level, index) => {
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
                                                    Сложность {level.difficulty} · пар {level.par} тиков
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

                        <h2 className="mt-10 text-sm font-bold uppercase tracking-wide text-gray-400 dark:text-gray-500">
                            Приговор · когда судьбы нет
                        </h2>
                        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                            Здесь стрелка может не прийти никуда: назовите сначала тип судьбы, а потом уточните его углом.
                        </p>

                        <ul className="mt-4 space-y-3">
                            {EIGEN_FATE_LEVELS.map((level, index) => {
                                const best = progress[level.level_id];
                                return (
                                    <li key={level.level_id}>
                                        <button
                                            type="button"
                                            onClick={() => startLevel(AIM_COUNT + index)}
                                            className="w-full flex items-center justify-between gap-4 p-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors text-left"
                                        >
                                            <div>
                                                <div className="font-medium text-gray-900 dark:text-white">{level.title}</div>
                                                <div className="text-xs text-gray-400 dark:text-gray-500">
                                                    Тир {level.tier}
                                                    {typeof best?.best_metric === 'number' && ` · точность ${best.best_metric}°`}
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

export default EigenArrowGamePage;
