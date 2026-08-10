// src/pages/BreachEchelonGamePage.tsx
//
// Обвязка игры «Взлом: Эшелон»: выбор уровня, прогресс с бэкенда и
// телеметрия. Сам игровой цикл — в BreachEchelonGame; здесь только сеть.
//
// Одна сессия телеметрии на заход: level_start открывает сессию (сервер
// возвращает session_id), move_made/scan_used/level_complete идут в неё,
// завершение закрывает сессию. Всё через общий api-инстанс — CSRF
// проставляется автоматически, поэтому события не теряются на 403.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BreachEchelonGame, { type BreachRunResult } from '../components/games/BreachEchelonGame';
import { BREACH_LEVELS } from '../games/breachEchelon/levels';
import type { RowOp } from '../games/matrix/rowOps';
import {
    getGameProgress, postGameEvents, upsertGameProgress,
    type GameEvent, type GameProgress,
} from '../api/studentApi';

const GAME_ID = 'breach_echelon' as const;

const now = () => new Date().toISOString();

const BreachEchelonGamePage = () => {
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
        const level = BREACH_LEVELS[index];
        sessionRef.current = undefined; // новая сессия на каждый заход
        setActiveIndex(index);
        emit([{ event_type: 'level_start', payload: { level_id: level.level_id, tier: level.tier }, client_ts: now() }]);
    };

    const activeLevel = activeIndex !== null ? BREACH_LEVELS[activeIndex] : null;

    const handleMove = (op: RowOp) => {
        if (!activeLevel) return;
        emit([{ event_type: 'move_made', payload: { level_id: activeLevel.level_id, op: op.kind }, client_ts: now() }]);
    };

    const handleScan = () => {
        if (!activeLevel) return;
        emit([{ event_type: 'scan_used', payload: { level_id: activeLevel.level_id }, client_ts: now() }]);
    };

    const handleComplete = async (result: BreachRunResult) => {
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
                    score: result.score,
                    moves: result.moves,
                    daemons: result.daemonsCompleted,
                    time_ms: result.timeMs,
                },
                client_ts: now(),
            }],
            true,
        );
        // Ноль звёзд рекордом не считается: заход без единой закрытой цели не
        // должен появляться в прогрессе как достижение.
        if (result.stars === 0) return;
        try {
            const saved = await upsertGameProgress(GAME_ID, activeLevel.level_id, result.stars, result.moves);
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
        if (next < BREACH_LEVELS.length) startLevel(next);
        else setActiveIndex(null);
    };

    return (
        <div className="min-h-screen bg-polar dark:bg-gray-900 transition-colors">
            <div className="max-w-4xl mx-auto px-4 py-10 mt-16">
                {activeLevel ? (
                    <BreachEchelonGame
                        key={`${activeLevel.level_id}-${activeIndex}`}
                        level={activeLevel}
                        bestStars={progress[activeLevel.level_id]?.best_stars}
                        hasNextLevel={activeIndex! < BREACH_LEVELS.length - 1}
                        onMove={handleMove}
                        onScan={handleScan}
                        onComplete={handleComplete}
                        onRestart={handleRestart}
                        onExit={handleExit}
                        onNextLevel={handleNextLevel}
                    />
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
