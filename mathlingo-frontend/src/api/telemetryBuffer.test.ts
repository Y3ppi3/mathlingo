// src/api/telemetryBuffer.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    createTelemetryBuffer, FLUSH_DELAY_MS, MAX_BUFFERED,
    type TelemetrySender,
} from './telemetryBuffer';
import type { GameEvent, GameEventsBatch } from './studentApi';

const ev = (event_type: string): GameEvent => ({ event_type, payload: {} });

/** Отправщик-протокол: помнит все пачки и отвечает фиксированным id сессии. */
const recorder = (sessionId = 42) => {
    const batches: GameEventsBatch[] = [];
    const send: TelemetrySender = async (batch) => {
        batches.push(batch);
        return { session_id: sessionId, accepted: batch.events.length };
    };
    return { batches, send };
};

describe('telemetryBuffer', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('частые события копятся, а не уходят по одному', () => {
        const { batches, send } = recorder();
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('move_made')]);
        buf.emit([ev('move_made')]);
        buf.emit([ev('move_made')]);

        expect(batches).toHaveLength(0);
        expect(buf.pending()).toBe(3);
    });

    it('накопленное уходит одной пачкой по таймеру', async () => {
        const { batches, send } = recorder();
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('move_made')]);
        buf.emit([ev('move_made')]);
        await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
        await buf.settled();

        expect(batches).toHaveLength(1);
        expect(batches[0].events).toHaveLength(2);
    });

    it('таймер не перезапускается на каждом событии — пачка уходит вовремя', async () => {
        const { batches, send } = recorder();
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('move_made')]);
        await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS - 100);
        buf.emit([ev('move_made')]); // позднее событие не должно отодвинуть отправку
        await vi.advanceTimersByTimeAsync(100);
        await buf.settled();

        expect(batches).toHaveLength(1);
        expect(batches[0].events).toHaveLength(2);
    });

    it('события жизненного цикла уходят немедленно', async () => {
        const { batches, send } = recorder();
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('level_start')]);
        await buf.settled();

        expect(batches).toHaveLength(1);
        expect(batches[0].events[0].event_type).toBe('level_start');
    });

    it('событие жизненного цикла увозит с собой всё накопленное', async () => {
        const { batches, send } = recorder();
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('move_made')]);
        buf.emit([ev('move_made')]);
        buf.emit([ev('level_complete')], true);
        await buf.settled();

        expect(batches).toHaveLength(1);
        expect(batches[0].events.map((e) => e.event_type))
            .toEqual(['move_made', 'move_made', 'level_complete']);
        expect(batches[0].end_session).toBe(true);
    });

    it('переполненный буфер уходит, не дожидаясь таймера', async () => {
        const { batches, send } = recorder();
        const buf = createTelemetryBuffer('brake_line', send);

        for (let i = 0; i < MAX_BUFFERED; i++) buf.emit([ev('move_made')]);
        await buf.settled();

        expect(batches).toHaveLength(1);
        expect(batches[0].events).toHaveLength(MAX_BUFFERED);
        expect(buf.pending()).toBe(0);
    });

    it('первая пачка идёт без session_id, следующие — с полученным', async () => {
        const { batches, send } = recorder(77);
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('level_start')]);
        await buf.settled();
        buf.emit([ev('level_complete')], true);
        await buf.settled();

        expect(batches[0].session_id).toBeUndefined();
        expect(batches[1].session_id).toBe(77);
    });

    it('две быстрые отправки не заводят вторую сессию: они сериализованы', async () => {
        // Отправщик отвечает не сразу — это и есть окно гонки: без цепочки
        // обе пачки ушли бы с пустым session_id, и сервер открыл бы две сессии.
        const batches: GameEventsBatch[] = [];
        let release: (() => void) | null = null;
        const send: TelemetrySender = async (batch) => {
            batches.push(batch);
            if (batches.length === 1) {
                await new Promise<void>((res) => { release = res; });
            }
            return { session_id: 5, accepted: batch.events.length };
        };
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('level_start')]);          // уходит сразу, ответ задержан
        buf.emit([ev('level_restart')]);        // тоже срочное — но должно ждать
        await vi.advanceTimersByTimeAsync(0);

        expect(batches).toHaveLength(1);        // вторая пачка ещё не отправлена
        release!();
        await buf.settled();

        expect(batches).toHaveLength(2);
        expect(batches[1].session_id).toBe(5);  // id уже известен
    });

    it('resetSession отправляет остаток со старой сессией и обнуляет id', async () => {
        const { batches, send } = recorder(9);
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('level_start')]);
        await buf.settled();
        buf.emit([ev('move_made')]);
        buf.resetSession();
        await buf.settled();
        buf.emit([ev('level_start')]);
        await buf.settled();

        expect(batches).toHaveLength(3);
        expect(batches[1].session_id).toBe(9);        // остаток — старой сессии
        expect(batches[1].events[0].event_type).toBe('move_made');
        expect(batches[2].session_id).toBeUndefined(); // дальше — новая сессия
    });

    it('после end_session следующая пачка начинает новую сессию сама', async () => {
        // Страница может забыть resetSession — буфер не должен дописывать
        // события в уже закрытую сессию.
        const { batches, send } = recorder(11);
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('level_start')]);
        await buf.settled();
        buf.emit([ev('level_complete')], true);
        await buf.settled();
        buf.emit([ev('level_start')]);
        await buf.settled();

        expect(batches[1].session_id).toBe(11);         // финиш — в свою сессию
        expect(batches[2].session_id).toBeUndefined();  // дальше — новая
    });

    it('пустой flush без end_session не шлёт запрос', async () => {
        const { batches, send } = recorder();
        const buf = createTelemetryBuffer('brake_line', send);

        buf.flush();
        await buf.settled();

        expect(batches).toHaveLength(0);
    });

    it('ошибка сети не роняет игру и не блокирует следующие пачки', async () => {
        const batches: GameEventsBatch[] = [];
        const send: TelemetrySender = async (batch) => {
            batches.push(batch);
            if (batches.length === 1) throw new Error('нет сети');
            return { session_id: 3, accepted: batch.events.length };
        };
        const buf = createTelemetryBuffer('brake_line', send);

        buf.emit([ev('level_start')]);
        await buf.settled();
        buf.emit([ev('level_complete')], true);
        await expect(buf.settled()).resolves.toBeUndefined();

        expect(batches).toHaveLength(2);
    });

    it('game_id проставляется в каждой пачке', async () => {
        const { batches, send } = recorder();
        const buf = createTelemetryBuffer('tangent_beat', send);

        buf.emit([ev('level_start')]);
        await buf.settled();

        expect(batches[0].game_id).toBe('tangent_beat');
    });
});
