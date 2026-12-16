// Настройки Чубзика: источник — профиль в AuthContext, сохранение через
// PUT /api/me/mascot. useAuth подменён «живым» состоянием тестовой обёртки,
// чтобы setUser перерисовывал дерево так же, как настоящий провайдер.
import { act, createContext, useContext, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type User = { id: number; username: string; email: string; mascot?: unknown };
type AuthValue = { status: 'authenticated' | 'unauthenticated'; user: User | null; setUser: (u: User) => void };
const TestAuth = vi.hoisted(() => ({ ctx: null as unknown as React.Context<AuthValue | null> }));
const apiMock = vi.hoisted(() => ({ updateMascotPreferences: vi.fn() }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => useContext(TestAuth.ctx)! }));
vi.mock('../../api/studentApi', () => apiMock);

TestAuth.ctx = createContext<AuthValue | null>(null);

import { MascotPreferencesProvider } from './MascotPreferences';
import { useMascotPreferences } from './mascotPreferencesContext';
import { resolveAppearance } from './appearanceContext';
import Chubzik from '../../components/mascot/Chubzik';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let setAuth: (v: { status: AuthValue['status']; user: User | null }) => void;
let prefs: ReturnType<typeof useMascotPreferences>;
function Harness({ children }: { children: ReactNode }) {
    const [state, setState] = useState<{ status: AuthValue['status']; user: User | null }>({ status: 'unauthenticated', user: null });
    setAuth = setState;
    const value: AuthValue = { ...state, setUser: (u) => setState((s) => ({ ...s, user: u })) };
    return <TestAuth.ctx.Provider value={value}>{children}</TestAuth.ctx.Provider>;
}
function Probe() { prefs = useMascotPreferences(); return <><Chubzik /><Chubzik form="icon" /></>; }

let container: HTMLDivElement;
let root: Root;
let link: HTMLLinkElement;
const alice: User = { id: 1, username: 'alice', email: 'a@example.com', mascot: null };
const bob: User = { id: 2, username: 'bob', email: 'b@example.com', mascot: { palette: 'ocean', style: 'space', animations: null } };
const mascots = () => [...container.querySelectorAll<SVGSVGElement>('[data-testid="chubzik"]')].filter((s) => !s.closest('[data-testid="favicon-source"]'));

function deferred<T>() { let resolve!: (v: T) => void, reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }

beforeEach(async () => {
    link = document.createElement('link');
    link.rel = 'icon'; link.type = 'image/svg+xml'; link.setAttribute('href', '/favicon.svg');
    document.head.appendChild(link);
    apiMock.updateMascotPreferences.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<Harness><MascotPreferencesProvider><Probe /></MascotPreferencesProvider></Harness>); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); link.remove(); });

describe('MascotPreferences', () => {
    it('гость — классический вид, сохранять нельзя, favicon исходный', () => {
        expect(prefs.appearance).toEqual({ palette: 'classic', style: 'classic', animations: true });
        expect(prefs.canSave).toBe(false);
        expect(mascots().every((s) => s.dataset.palette === 'classic')).toBe(true);
        expect(link.getAttribute('href')).toBe('/favicon.svg');
    });

    it('вход: выбор аккаунта применяется ко всем Чубзикам и к favicon; выход — сброс', async () => {
        await act(async () => setAuth({ status: 'authenticated', user: bob }));
        expect(mascots().map((s) => `${s.dataset.palette}/${s.dataset.style}`)).toEqual(['ocean/space', 'ocean/space']);
        expect(link.getAttribute('href')).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
        expect(decodeURIComponent(link.getAttribute('href')!)).toContain('data-palette="ocean"');
        // Отдельный SVG-документ рисуется как картинка только с пространством имён.
        expect(decodeURIComponent(link.getAttribute('href')!)).toMatch(/^data:image\/svg\+xml;charset=utf-8,<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
        await act(async () => setAuth({ status: 'unauthenticated', user: null }));
        expect(mascots().every((s) => s.dataset.palette === 'classic')).toBe(true);
        expect(link.getAttribute('href')).toBe('/favicon.svg');
    });

    it('смена аккаунта: настройки прошлого не остаются', async () => {
        await act(async () => setAuth({ status: 'authenticated', user: bob }));
        await act(async () => setAuth({ status: 'authenticated', user: alice }));
        expect(prefs.appearance).toEqual({ palette: 'classic', style: 'classic', animations: true });
        expect(link.getAttribute('href')).toBe('/favicon.svg');
    });

    it('сохранение: сразу обновляет все экземпляры, на сервер уходят null для значений по умолчанию', async () => {
        await act(async () => setAuth({ status: 'authenticated', user: alice }));
        const d = deferred<unknown>();
        apiMock.updateMascotPreferences.mockReturnValue(d.promise);
        let p!: Promise<void>;
        await act(async () => { p = prefs.save({ palette: 'ginger', style: 'classic', animations: false }); });
        expect(apiMock.updateMascotPreferences).toHaveBeenCalledWith({ palette: 'ginger', style: null, animations: false });
        expect(mascots().every((s) => s.dataset.palette === 'ginger' && s.dataset.animated === 'false')).toBe(true);
        await act(async () => { d.resolve({ palette: 'ginger', style: null, animations: false }); await p; });
        expect(prefs.appearance).toEqual({ palette: 'ginger', style: 'classic', animations: false });
    });

    it('ошибка сохранения — откат к прежнему виду и исключение для формы', async () => {
        await act(async () => setAuth({ status: 'authenticated', user: bob }));
        apiMock.updateMascotPreferences.mockRejectedValue(new Error('500'));
        let error: unknown;
        await act(async () => { await prefs.save({ palette: 'rose', style: 'cozy', animations: true }).catch((e) => { error = e; }); });
        expect(error).toBeInstanceOf(Error);
        expect(prefs.appearance).toMatchObject({ palette: 'ocean', style: 'space' });
    });

    it('ответ, пришедший после смены аккаунта, не применяется к новому', async () => {
        await act(async () => setAuth({ status: 'authenticated', user: alice }));
        const d = deferred<unknown>();
        apiMock.updateMascotPreferences.mockReturnValue(d.promise);
        let p!: Promise<void>;
        await act(async () => { p = prefs.save({ palette: 'rose', style: 'emo', animations: true }); });
        await act(async () => setAuth({ status: 'authenticated', user: bob }));
        await act(async () => { d.resolve({ palette: 'rose', style: 'emo', animations: null }); await p; });
        expect(prefs.appearance).toMatchObject({ palette: 'ocean', style: 'space' });
    });

    it('неизвестные id с сервера не ломают рендер — классический вид', () => {
        expect(resolveAppearance({ palette: 'neon', style: '<svg>', animations: 'yes' as never }))
            .toEqual({ palette: 'classic', style: 'classic', animations: true });
    });

    it('настройки не пишутся в localStorage', async () => {
        const spy = vi.spyOn(Storage.prototype, 'setItem');
        await act(async () => setAuth({ status: 'authenticated', user: alice }));
        apiMock.updateMascotPreferences.mockResolvedValue({ palette: 'mint', style: null, animations: null });
        await act(async () => { await prefs.save({ palette: 'mint', style: 'classic', animations: true }); });
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });
});
