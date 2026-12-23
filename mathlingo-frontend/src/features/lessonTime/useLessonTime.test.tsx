import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendLessonTime } from '../../api/studentApi';
import { IDLE_AFTER_MS, SEND_EVERY_MS, useLessonTime } from './useLessonTime';

vi.mock('../../api/studentApi', () => ({ sendLessonTime: vi.fn(() => Promise.resolve()) }));
const flags = { onboarding: true };
vi.mock('../flags/FeaturesContext', () => ({
    useFeatures: () => ({ isOn: (key: string) => key === 'onboarding' && flags.onboarding }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function renderHook(use: () => void) {
    const root = createRoot(document.createElement('div'));
    function Probe() {
        use();
        return null;
    }
    act(() => root.render(<Probe />));
    return { unmount: () => act(() => root.unmount()) };
}

const send = vi.mocked(sendLessonTime);
const last = () => send.mock.calls[send.mock.calls.length - 1][0];

function show(state: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
    vi.useFakeTimers();
    send.mockClear();
    send.mockImplementation(() => Promise.resolve());
    flags.onboarding = true;
    show('visible');
});
afterEach(() => vi.useRealTimers());

describe('useLessonTime', () => {
    it('шлёт нарастающий итог по одному визиту и остаток при уходе', async () => {
        const hook = renderHook(() => useLessonTime(7, 'practice', true));
        await pass(SEND_EVERY_MS * 2 + 4000);
        expect(send).toHaveBeenCalledTimes(2);
        hook.unmount();
        expect(send.mock.calls.map(([body]) => body.active_ms)).toEqual([15_000, 30_000, 34_000]);
        expect(new Set(send.mock.calls.map(([body]) => body.visit_id)).size).toBe(1);
        expect(last()).toMatchObject({ skill_id: 7, step: 'practice' });
        expect(last().visit_id).toMatch(/^[A-Za-z0-9-]{8,36}$/);
    });

    it('не считает скрытую вкладку', async () => {
        const hook = renderHook(() => useLessonTime(7, 'recheck', true));
        await pass(3000);
        act(() => show('hidden'));
        expect(last().active_ms).toBe(3000);
        await pass(60_000);
        act(() => show('visible'));
        await pass(2000);
        hook.unmount();
        expect(last().active_ms).toBe(5000);
    });

    it('перестаёт считать после долгого простоя и продолжает после действия', async () => {
        const hook = renderHook(() => useLessonTime(7, 'practice', true));
        await pass(IDLE_AFTER_MS * 3);
        const idle = last().active_ms;
        expect(idle).toBeLessThanOrEqual(IDLE_AFTER_MS);
        expect(idle).toBeGreaterThanOrEqual(IDLE_AFTER_MS - SEND_EVERY_MS); // хвост до 15 с уйдёт позже
        act(() => { window.dispatchEvent(new Event('keydown')); });
        await pass(10_000);
        hook.unmount();
        expect(last().active_ms).toBeGreaterThanOrEqual(IDLE_AFTER_MS + 8000);
        expect(last().active_ms).toBeLessThanOrEqual(IDLE_AFTER_MS + 10_000);
    });

    it('молчит, пока занятие не идёт или функции выключены', async () => {
        renderHook(() => useLessonTime(7, 'practice', false)).unmount();
        flags.onboarding = false;
        const hook = renderHook(() => useLessonTime(7, 'practice', true));
        await pass(SEND_EVERY_MS * 2);
        hook.unmount();
        expect(send).not.toHaveBeenCalled();
    });

    it('после сбоя повторяет не чаще обычного', async () => {
        for (const status of [500, 429, undefined]) {
            send.mockClear();
            send.mockImplementation(() => Promise.reject(Object.assign(new Error(), {
                isAxiosError: true, response: status ? { status } : undefined,
            })));
            const hook = renderHook(() => useLessonTime(7, 'practice', true));
            await pass(60_000);
            expect(send.mock.calls.length, String(status)).toBe(4);
            hook.unmount();
        }
    });

    it('после отказа сервера не повторяет, после сбоя связи — повторяет', async () => {
        send.mockImplementation(() => Promise.reject(Object.assign(new Error(), { isAxiosError: true, response: { status: 404 } })));
        const refused = renderHook(() => useLessonTime(7, 'practice', true));
        await pass(SEND_EVERY_MS * 3);
        refused.unmount();
        expect(send).toHaveBeenCalledTimes(1);

        send.mockClear();
        send.mockImplementationOnce(() => Promise.reject(new Error('offline')));
        const offline = renderHook(() => useLessonTime(7, 'practice', true));
        await pass(SEND_EVERY_MS + 2000);
        offline.unmount();
        expect(send.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
});

describe('useLessonTime: текущий визит', () => {
    it('отдаёт идущий визит с набранным временем и ничего после ухода', async () => {
        let snapshot: (() => { visit_id: string; active_ms: number } | null) | undefined;
        const hook = renderHook(() => { snapshot = useLessonTime(7, 'practice', true); });
        await pass(3000);
        const now = snapshot!();
        expect(now?.active_ms).toBe(3000);
        hook.unmount();
        expect(snapshot!()).toBeNull();
        expect(send.mock.calls.at(-1)![0].visit_id).toBe(now!.visit_id);
    });
});
