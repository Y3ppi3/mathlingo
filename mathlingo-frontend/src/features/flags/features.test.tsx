// Флаги в интерфейсе: значения по умолчанию совпадают с реестром сервера,
// выключенный раздел — сообщение вместо страницы, смена аккаунта сбрасывает
// флаги, ответ feature_disabled и возврат на вкладку перечитывают их.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ value: { status: 'authenticated', user: { id: 1 } as { id: number } | null } }));
const apiMock = vi.hoisted(() => ({ api: { get: vi.fn() } }));
vi.mock('../../api/studentApi', () => apiMock);
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth.value }));

import { FALLBACK, FeaturesProvider, useFeatures } from './FeaturesContext';
import FeatureGate from './FeatureGate';
import { FEATURE_DISABLED_EVENT } from '../../api/events';
import { changeLocale } from '../../i18n/config';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
async function flush() { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); }

function Probe() {
    const { isOn } = useFeatures();
    return <span data-testid="probe">{isOn('tutors') ? 'on' : 'off'}</span>;
}
const ui = () => (
    <MemoryRouter>
        <FeaturesProvider>
            <Probe />
            <FeatureGate feature="leaderboard"><p data-testid="board">board</p></FeatureGate>
        </FeaturesProvider>
    </MemoryRouter>
);
const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

beforeEach(async () => {
    apiMock.api.get.mockReset();
    auth.value = { status: 'authenticated', user: { id: 1 } };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await changeLocale('ru');
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

describe('флаги функций в интерфейсе', () => {
    it('значения по умолчанию совпадают с реестром на сервере', () => {
        const src = readFileSync(resolve(__dirname, '../../../../mathlingo-backend/app/services/feature_flags.py'), 'utf8');
        for (const [key, def] of Object.entries(FALLBACK)) {
            const m = src.match(new RegExp(`FlagDef\\("${key}",\\s*"[^"]*",\\s*(True|False)`));
            expect(m, key).not.toBeNull();
            expect(m![1] === 'True', key).toBe(def);
        }
    });

    it('выключенный раздел — понятное сообщение; без ответа — значения по умолчанию', async () => {
        let resolveGet: (v: unknown) => void = () => {};
        apiMock.api.get.mockReturnValue(new Promise((r) => { resolveGet = r; }));
        await act(async () => { root.render(ui()); });
        expect(text('probe')).toBe('on');          // до ответа — по умолчанию
        expect(text('board')).toBe('board');
        await act(async () => { resolveGet({ data: { tutors: false, leaderboard: false } }); });
        await flush();
        expect(text('probe')).toBe('off');
        expect(text('board')).toBeNull();
        expect(text('feature-unavailable')).toContain('Раздел временно недоступен');
    });

    it('сбой запроса не прячет разделы', async () => {
        apiMock.api.get.mockRejectedValue(new Error('network'));
        await act(async () => { root.render(ui()); });
        await flush();
        expect(text('probe')).toBe('on');
    });

    it('feature_disabled от сервера и смена аккаунта перечитывают флаги', async () => {
        apiMock.api.get.mockResolvedValueOnce({ data: { tutors: true } }).mockResolvedValueOnce({ data: { tutors: false } });
        await act(async () => { root.render(ui()); });
        await flush();
        expect(text('probe')).toBe('on');
        await act(async () => { window.dispatchEvent(new CustomEvent(FEATURE_DISABLED_EVENT, { detail: { feature: 'tutors' } })); });
        await flush();
        expect(text('probe')).toBe('off');
        // Другой аккаунт: флаги прошлого не переживают смену.
        apiMock.api.get.mockResolvedValueOnce({ data: { tutors: true } });
        auth.value = { status: 'authenticated', user: { id: 2 } };
        await act(async () => { root.render(ui()); });
        await flush();
        expect(text('probe')).toBe('on');
        expect(apiMock.api.get).toHaveBeenCalledTimes(3);
    });

    it('гость не запрашивает /api/features', async () => {
        auth.value = { status: 'unauthenticated', user: null };
        await act(async () => { root.render(ui()); });
        await flush();
        expect(apiMock.api.get).not.toHaveBeenCalled();
    });

    it('возврат на вкладку перечитывает флаги не чаще раза в 10 с', async () => {
        apiMock.api.get.mockResolvedValue({ data: { tutors: true } });
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        await act(async () => { root.render(ui()); });
        await flush();
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(apiMock.api.get).toHaveBeenCalledTimes(1);
        now.mockReturnValue(1_011_000);
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        await flush();
        expect(apiMock.api.get).toHaveBeenCalledTimes(2);
        now.mockRestore();
    });
});
