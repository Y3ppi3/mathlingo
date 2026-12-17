// src/api/telemetryBuffer.ts
//
// Буфер телеметрии: копит события и отдаёт их отправщику пачками.
//
// Зачем. Эндпоинт POST /api/games/events с самого начала принимает МАССИВ
// событий, но страницы слали по одному запросу на каждое действие игрока.
// Каждый такой запрос стоит серверу аутентификации, SELECT сессии, INSERT и
// коммита — то есть один клик мышью превращался в транзакцию в базе. На
// уровне из полусотни ходов это полсотни запросов там, где хватает двух-трёх.
//
// Как. События жизненного цикла уровня (старт, финиш, выход, рестарт) уходят
// сразу: их немного, и по ним считается воронка. Частые внутриигровые события
// копятся и улетают одной пачкой — по таймеру, по переполнению буфера или
// вместе с ближайшим событием жизненного цикла.
//
// Чистый модуль без React: отправщик передаётся аргументом, поэтому логику
// можно проверить тестами напрямую. React-обёртка — src/hooks/useGameTelemetry.
import { isPreviewMode } from '../games/learningContext';
import type { GameEvent, GameEventsBatch, GameEventsBatchResult, GameId } from './studentApi';

/**
 * События, которые не откладываются. Это границы уровня: по ним строится
 * воронка «начал → дошёл → бросил», и задержка исказила бы её, если игрок
 * закроет вкладку сразу после действия.
 *
 * Побочный полезный эффект: level_start уходит первым и заводит сессию, так
 * что у последующих пачек уже есть session_id и сервер не открывает вторую.
 */
export const IMMEDIATE_EVENTS = new Set([
    'level_start',
    'level_complete',
    'level_abandon',
    'level_restart',
]);

/** Пауза, после которой копившиеся события уходят сами. */
export const FLUSH_DELAY_MS = 4000;

/** Потолок буфера: длинный уровень не должен копить события бесконечно. */
export const MAX_BUFFERED = 25;

export type TelemetrySender = (batch: GameEventsBatch) => Promise<GameEventsBatchResult>;

export interface TelemetryBuffer {
    /** Поставить события в очередь. */
    emit: (events: GameEvent[], endSession?: boolean) => void;
    /** Отправить накопленное немедленно. */
    flush: (endSession?: boolean) => void;
    /**
     * Начать новую сессию со следующего события. Незакрытый буфер прошлой
     * сессии сначала уходит — иначе её события приписались бы новой.
     */
    resetSession: () => void;
    /** Сколько событий ждёт отправки. Нужно тестам и отладке. */
    pending: () => number;
    /** Дождаться завершения всех отправок. Нужно тестам. */
    settled: () => Promise<void>;
}

export const createTelemetryBuffer = (gameId: GameId, send: TelemetrySender): TelemetryBuffer => {
    // Буфер, созданный в предпросмотре администратора, не отправляет ничего —
    // даже если отложенная отправка сработает уже после выхода из него.
    const preview = isPreviewMode();
    let buffer: GameEvent[] = [];
    let sessionId: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Отправки выстроены в цепочку, а не идут параллельно. Иначе две пачки,
    // выпущенные до ответа на первую, обе ушли бы без session_id, и сервер
    // завёл бы две сессии на один заход.
    let chain: Promise<void> = Promise.resolve();

    const flush = (endSession = false) => {
        if (timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
        }
        const events = buffer;
        buffer = [];
        if (preview || (events.length === 0 && !endSession)) return;

        chain = chain.then(async () => {
            try {
                const result = await send({
                    game_id: gameId,
                    session_id: sessionId,
                    events,
                    end_session: endSession,
                });
                // Закрытая сессия больше не принимает смысловых событий: всё,
                // что придёт дальше, относится к следующему заходу. Сбрасываем
                // id здесь, а не полагаемся на resetSession в странице — иначе
                // игра, которая его не вызвала, дописывала бы ходы в уже
                // завершённую сессию и портила статистику длительности.
                sessionId = endSession ? undefined : result.session_id;
            } catch {
                /* нет сети/403 — телеметрия best-effort */
            }
        });
    };

    const emit = (events: GameEvent[], endSession = false) => {
        if (events.length > 0) buffer.push(...events);

        const urgent = endSession
            || events.some((e) => IMMEDIATE_EVENTS.has(e.event_type))
            || buffer.length >= MAX_BUFFERED;

        if (urgent) {
            flush(endSession);
            return;
        }
        if (timer === undefined) {
            timer = setTimeout(() => {
                timer = undefined;
                flush();
            }, FLUSH_DELAY_MS);
        }
    };

    const resetSession = () => {
        flush();
        // Сброс id ставим в ту же цепочку: пачка выше должна успеть уйти со
        // старым session_id, а не с пустым.
        chain = chain.then(() => {
            sessionId = undefined;
        });
    };

    return {
        emit,
        flush,
        resetSession,
        pending: () => buffer.length,
        settled: () => chain,
    };
};
