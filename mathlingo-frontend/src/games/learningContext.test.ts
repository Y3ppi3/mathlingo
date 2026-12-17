// Контекст запуска игры: назначение из адреса и предпросмотр администратора
// (docs/LEARNING_ARCHITECTURE.md). Главное — в предпросмотре ни один запрос
// игры не доходит до сети, а самостоятельная игра не несёт поля назначения.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter } from 'axios';
import { api, getGameProgress, getGameState, postGameEvents, putGameState, submitGameAttempt, upsertGameProgress } from '../api/studentApi';
import { createTelemetryBuffer } from '../api/telemetryBuffer';
import { assignmentContext, enterPreviewMode, isPreviewMode, withAssignment } from './learningContext';

describe('контекст назначения', () => {
    it('читается из адреса; мусор и чужие символы отбрасываются', () => {
        expect(assignmentContext('?assignment=12&stage=s2')).toEqual({ assignment_id: 12, stage_key: 's2' });
        expect(assignmentContext('?assignment=12')).toEqual({ assignment_id: 12 });
        expect(assignmentContext('?assignment=12&stage=этап')).toEqual({ assignment_id: 12 });
        expect(assignmentContext('?assignment=0')).toBeNull();
        expect(assignmentContext('?assignment=1e3')).toBeNull();
        expect(assignmentContext('?assignment=-4')).toBeNull();
        expect(assignmentContext('')).toBeNull();
    });

    it('ссылка из задания добавляет контекст к адресу игры', () => {
        expect(withAssignment('/games/gauss_jordan', 7, 'a')).toBe('/games/gauss_jordan?assignment=7&stage=a');
        expect(withAssignment('/games/x?difficulty=2', 7)).toBe('/games/x?difficulty=2&assignment=7');
    });
});

describe('запись результата', () => {
    let sent: { url?: string; data?: string }[];
    let original: typeof api.defaults.adapter;
    beforeEach(() => {
        sent = [];
        original = api.defaults.adapter;
        const network: AxiosAdapter = async (config) => {
            sent.push({ url: config.url, data: config.data as string });
            return { data: { is_correct: true, game_id: 'x', level_id: 'l', best_stars: 1 }, status: 200, statusText: 'OK', headers: {}, config };
        };
        api.defaults.adapter = network;
    });
    afterEach(() => {
        api.defaults.adapter = original;
        window.history.replaceState(null, '', '/');
    });

    it('самостоятельная игра не передаёт назначение', async () => {
        await upsertGameProgress('gauss_jordan', 'l1', 3);
        expect(JSON.parse(sent[0].data!)).not.toHaveProperty('assignment_id');
    });

    it('игра из задания передаёт назначение и этап', async () => {
        window.history.replaceState(null, '', '/games/gauss_jordan?assignment=5&stage=s1');
        await upsertGameProgress('gauss_jordan', 'l1', 3);
        await submitGameAttempt(9, 8, 10);
        expect(JSON.parse(sent[0].data!)).toMatchObject({ assignment_id: 5, stage_key: 's1' });
        expect(JSON.parse(sent[1].data!)).toMatchObject({ assignment_id: 5, stage_key: 's1', score: 8 });
    });
});

describe('предпросмотр администратора', () => {
    let networkCalls: number;
    let original: typeof api.defaults.adapter;
    beforeEach(() => {
        networkCalls = 0;
        original = api.defaults.adapter;
        api.defaults.adapter = (async () => { networkCalls += 1; throw new Error('сеть недоступна в тесте'); }) as AxiosAdapter;
    });
    afterEach(() => { api.defaults.adapter = original; });

    it('запись прогресса, телеметрии, сохранения и попытки не уходят в сеть', async () => {
        const leave = enterPreviewMode();
        try {
            expect(isPreviewMode()).toBe(true);
            const saved = await upsertGameProgress('gauss_jordan', 'l1', 2, 10);
            expect(saved).toMatchObject({ game_id: 'gauss_jordan', level_id: 'l1', best_stars: 2, assignment: null });
            expect(await getGameProgress('gauss_jordan')).toEqual([]);
            expect((await getGameState('basis_empire')).state).toBeNull();
            await putGameState('basis_empire', { coins: 1 });
            expect((await postGameEvents({ game_id: 'gauss_jordan', events: [{ event_type: 'move_made', payload: {} }] })).accepted).toBe(1);
            expect((await submitGameAttempt(3, 6, 10)).is_correct).toBe(true);
            expect((await submitGameAttempt(3, 2, 10)).is_correct).toBe(false);
            // Всё, что предпросмотр не знает, отклоняется, а не уходит на сервер.
            await expect(api.post('/api/me/update', {})).rejects.toThrow(/предпросмотре/);
        } finally {
            leave();
        }
        expect(networkCalls).toBe(0);
        expect(isPreviewMode()).toBe(false);
    });

    it('буфер телеметрии из предпросмотра молчит и после выхода из него', async () => {
        vi.useFakeTimers();
        const send = vi.fn(async () => ({ session_id: 1, accepted: 1 }));
        const leave = enterPreviewMode();
        const buf = createTelemetryBuffer('gauss_jordan', send);
        buf.emit([{ event_type: 'move_made', payload: {} }]);
        leave();
        vi.advanceTimersByTime(60_000);
        buf.flush(true);
        await buf.settled();
        expect(send).not.toHaveBeenCalled();
        vi.useRealTimers();
    });

    it('повторный выход не снимает чужой предпросмотр', () => {
        const a = enterPreviewMode();
        const b = enterPreviewMode();
        a();
        a();
        expect(isPreviewMode()).toBe(true);
        b();
        expect(isPreviewMode()).toBe(false);
    });
});
