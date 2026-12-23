// src/hooks/useGameLevels.ts
//
// Обвязка уровня для внутренних игр: прогресс с бэкенда, сессия телеметрии и
// переходы между уровнями.
//
// Зачем: у двадцати игр страница-обвязка была скопирована слово в слово —
// одинаковые загрузка прогресса, resetSession на каждом заходе, level_start /
// level_abandon / level_complete, сохранение рекорда и переход к следующему
// уровню. Различались только game_id, список уровней и payload событий.
// Копия ошибается там, где оригинал был прав: например, в одной из копий
// upsertGameProgress ждали ПОСЛЕ телеметрии, и перезагрузка сразу после хода
// теряла рекорд целиком.
//
// Что осталось за пределами хука намеренно: сам игровой цикл (он у каждой игры
// свой) и вычисление метрики рекорда — у «Тормози по касательной» метрика
// «больше = лучше» и в неё уходит par − score, а не score.
import { announceAssignmentResult } from '../games/learningContext';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    getGameProgress, upsertGameProgress,
    type GameId, type GameProgress,
} from '../api/studentApi';
import { useGameTelemetry } from './useGameTelemetry';

/** Минимум, который хук требует от уровня: остальные поля — дело игры. */
export interface LevelLike {
    level_id: string;
}

export interface FinishArgs {
    stars: number;
    /** Рекорд. undefined — не обновлять (например, заезд «грязный»). */
    metric?: number;
    /** Дополнительные поля в payload события level_complete. */
    payload?: Record<string, unknown>;
    /**
     * false — событие отправить, но рекорд НЕ сохранять. Нужно «Взлому:
     * Эшелон»: заход без единой закрытой цели не должен появляться в
     * прогрессе как достижение, хотя в аналитику попасть должен.
     */
    save?: boolean;
}

export interface GameLevelsOptions<L> {
    /**
     * Дополнительные поля в payload события level_start. Задаётся опцией, а не
     * аргументом startLevel: уровень запускается ДВУМЯ путями — из списка и
     * кнопкой «дальше» после победы, и события на этих путях должны быть
     * одинаковыми. Аргумент про второй путь легко забыть.
     */
    startPayload?: (level: L) => Record<string, unknown>;
    /**
     * Отложить level_start до beginLevel(). Для игр с пробным примером перед
     * полем: заход открывается, когда игрок впервые попал на обычное поле, а
     * не при выборе уровня. Ушёл из примера, не дойдя до поля, — ни
     * level_start, ни level_abandon: раунда не было.
     */
    deferStart?: (level: L) => boolean;
}

export const useGameLevels = <L extends LevelLike>(
    gameId: GameId,
    levels: readonly L[],
    options: GameLevelsOptions<L> = {},
) => {
    const { startPayload, deferStart } = options;
    // Индекс уровня, чей level_start отложен и ещё не отправлен.
    const pendingStart = useRef<number | null>(null);
    const [progress, setProgress] = useState<Record<string, GameProgress>>({});
    const [activeIndex, setActiveIndex] = useState<number | null>(null);

    const loadProgress = useCallback(async () => {
        try {
            const rows = await getGameProgress(gameId);
            setProgress(Object.fromEntries(rows.map((p) => [p.level_id, p])));
        } catch {
            // Прогресс не критичен для игры — молча продолжаем без рекордов.
        }
    }, [gameId]);

    useEffect(() => { loadProgress(); }, [loadProgress]);

    // Телеметрия пакетами: частые события копятся, границы уровня уходят
    // сразу. Логика — в src/api/telemetryBuffer.ts.
    const { emit, resetSession } = useGameTelemetry(gameId);

    const activeLevel = activeIndex !== null ? levels[activeIndex] : null;

    /** Событие внутри текущего уровня; level_id подставляется сам. */
    const track = useCallback((eventType: string, payload: Record<string, unknown> = {}, flush = false) => {
        if (activeIndex === null) return;
        emit([{
            event_type: eventType,
            payload: { level_id: levels[activeIndex].level_id, ...payload },
            client_ts: new Date().toISOString(),
        }], flush);
    }, [activeIndex, emit, levels]);

    const emitStart = useCallback((index: number) => {
        const level = levels[index];
        emit([{
            event_type: 'level_start',
            payload: { level_id: level.level_id, ...(startPayload?.(level) ?? {}) },
            client_ts: new Date().toISOString(),
        }]);
    }, [emit, levels, startPayload]);

    const startLevel = useCallback((index: number) => {
        resetSession(); // новая сессия на каждый заход
        setActiveIndex(index);
        if (deferStart?.(levels[index])) {
            pendingStart.current = index;
            return;
        }
        pendingStart.current = null;
        emitStart(index);
    }, [deferStart, emitStart, levels, resetSession]);

    /** Игрок впервые на обычном поле: отправить отложенный level_start. Повторный вызов — no-op. */
    const beginLevel = useCallback(() => {
        const index = pendingStart.current;
        if (index === null) return;
        pendingStart.current = null;
        emitStart(index);
    }, [emitStart]);

    const finishLevel = useCallback(async ({ stars, metric, payload = {}, save = true }: FinishArgs) => {
        if (activeIndex === null) return;
        const level = levels[activeIndex];
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        emit([{
            event_type: 'level_complete',
            payload: { level_id: level.level_id, stars, ...payload },
            client_ts: new Date().toISOString(),
        }], true);
        if (!save) return;
        try {
            const saved = await upsertGameProgress(gameId, level.level_id, stars, metric);
            setProgress((prev) => ({ ...prev, [level.level_id]: saved }));
            if (saved.assignment) announceAssignmentResult(saved.assignment);
        } catch {
            /* прогресс не сохранился — рекорд просто не обновится */
        }
    }, [activeIndex, emit, gameId, levels]);

    /** Выход из уровня. solved=false трактуется как брошенный заход. */
    const exitLevel = useCallback((solved: boolean) => {
        const neverStarted = pendingStart.current !== null;
        pendingStart.current = null;
        if (!solved && activeIndex !== null && !neverStarted) {
            emit([{
                event_type: 'level_abandon',
                payload: { level_id: levels[activeIndex].level_id },
                client_ts: new Date().toISOString(),
            }], true);
        }
        resetSession();
        setActiveIndex(null);
    }, [activeIndex, emit, levels, resetSession]);

    const nextLevel = useCallback(() => {
        if (activeIndex === null) return;
        const next = activeIndex + 1;
        if (next < levels.length) startLevel(next);
        else setActiveIndex(null);
    }, [activeIndex, levels.length, startLevel]);

    const hasNextLevel = activeIndex !== null && activeIndex < levels.length - 1;

    const best = useMemo(
        () => (levelId: string) => progress[levelId],
        [progress],
    );

    return {
        progress, best,
        activeIndex, activeLevel, hasNextLevel,
        startLevel, beginLevel, finishLevel, exitLevel, nextLevel, track,
    };
};

export default useGameLevels;
