// Оформление (docs/APPEARANCE.md): перенос старых ключей, одинаковость
// public/theme-init.js и TypeScript, изоляция аккаунтов, контраст акцентов.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type User = { id: number; appearance?: unknown };
const auth = vi.hoisted(() => ({
    status: 'unauthenticated' as 'loading' | 'authenticated' | 'unauthenticated',
    user: null as User | null,
    setUser: vi.fn(),
}));
const apiMock = vi.hoisted(() => ({ put: vi.fn() }));
const adminMock = vi.hoisted(() => ({ put: vi.fn(), get: vi.fn() }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../api/studentApi', () => ({ api: apiMock }));

import { AppearanceProvider } from './AppearanceProvider';
import { useAppearance } from './context';
import { applyAppearance, isGamePath } from './apply';
import { ACCENTS, DEFAULT_APPEARANCE, normalize, type Appearance } from './registry';
import { ACTIVE_KEY, GUEST_KEY, readActive, writeActive, writeGuest } from './storage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INIT = readFileSync(resolve(__dirname, '../../public/theme-init.js'), 'utf8');
const html = document.documentElement;
let osDark = false;
const snapshot = () => ({
    dark: html.classList.contains('dark'), style: html.getAttribute('data-style'), accent: html.getAttribute('data-accent'),
    motion: html.classList.contains('ml-reduce-motion'), transp: html.classList.contains('ml-reduce-transparency'),
});
function resetHtml() {
    html.className = '';
    ['data-style', 'data-accent', 'data-game', 'style'].forEach((a) => html.removeAttribute(a));
}

beforeEach(() => {
    localStorage.clear();  // jsdom-хранилище теста, не пользовательское
    resetHtml();
    osDark = false;
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
        matches: q.includes('dark') ? osDark : false, media: q,
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
});

describe('перенос и разбор', () => {
    it('без сохранённого — «как в системе» и Classic', () => {
        expect(readActive()).toEqual(DEFAULT_APPEARANCE);
    });
    it('mathlingo.theme переносится как явная схема, стиль — Classic', () => {
        localStorage.setItem('mathlingo.theme', 'dark');
        expect(readActive()).toEqual({ ...DEFAULT_APPEARANCE, scheme: 'dark' });
    });
    it('самый старый ключ theme переворачивается (D5)', () => {
        localStorage.setItem('theme', 'light');
        expect(readActive().scheme).toBe('dark');
        localStorage.setItem('theme', 'dark');
        expect(readActive().scheme).toBe('light');
    });
    it('самый старый ключ theme не перезаписывается (D5)', () => {
        localStorage.setItem('theme', 'light');
        writeGuest({ ...DEFAULT_APPEARANCE, scheme: 'light' });
        writeActive({ ...DEFAULT_APPEARANCE, scheme: 'light' }, 'guest');
        expect(localStorage.getItem('theme')).toBe('light');
    });
    it('неизвестное и испорченное — значения по умолчанию', () => {
        expect(normalize({ style: 'neon', accent: '#f00', scheme: 'x', motion: 1 })).toEqual(DEFAULT_APPEARANCE);
        localStorage.setItem(ACTIVE_KEY, '{oops');
        expect(readActive()).toEqual(DEFAULT_APPEARANCE);
    });
});

describe('public/theme-init.js совпадает с applyAppearance', () => {
    const cases: [string, Record<string, string>, boolean][] = [
        ['пусто, ОС светлая', {}, false],
        ['пусто, ОС тёмная', {}, true],
        ['старый mathlingo.theme', { 'mathlingo.theme': 'dark' }, false],
        ['самый старый theme', { theme: 'light' }, false],
        ['полный набор', { [ACTIVE_KEY]: JSON.stringify({ scheme: 'system', style: 'glass', accent: 'teal', motion: 'reduced', transparency: 'reduced' }) }, true],
        ['minimal светлая', { [ACTIVE_KEY]: JSON.stringify({ scheme: 'light', style: 'minimal', accent: 'indigo' }) }, true],
        ['мусор в значениях', { [ACTIVE_KEY]: JSON.stringify({ scheme: 'neon', style: 'x', accent: 'red' }) }, true],
        ['испорченный JSON', { [ACTIVE_KEY]: '{', 'mathlingo.theme': 'dark' }, false],
    ];
    it.each(cases)('%s', (_n, store, dark) => {
        osDark = dark;
        Object.entries(store).forEach(([k, v]) => localStorage.setItem(k, v));
        new Function(INIT)();
        const fromScript = snapshot();
        resetHtml();
        applyAppearance(readActive(), html, dark);
        expect(fromScript).toEqual(snapshot());
    });
});

describe('акценты', () => {
    // Белый текст на кнопке акцентного цвета — WCAG AA (4.5:1).
    const lum = (rgb: string) => {
        const [r, g, b] = rgb.split(' ').map(Number).map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    it.each(Object.entries(ACCENTS))('%s: контраст с белым ≥ 4.5', (_id, rgb) => {
        expect(1.05 / (lum(rgb) + 0.05)).toBeGreaterThanOrEqual(4.5);
    });
    it('значения в CSS совпадают с реестром', () => {
        const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
        for (const [id, rgb] of Object.entries(ACCENTS)) {
            if (id === 'indigo') continue;
            expect(css).toContain(`html[data-accent="${id}"] `);
            expect(css).toMatch(new RegExp(`data-accent="${id}"\\]\\s*\\{ --ml-brand: ${rgb};`));
        }
    });
});

it('игровые экраны распознаются, таблица лидеров — нет', () => {
    expect(isGamePath('/games/gauss-jordan')).toBe(true);
    expect(isGamePath('/exam/42')).toBe(true);
    expect(isGamePath('/games')).toBe(false);
    expect(isGamePath('/games/leaderboard')).toBe(false);
});

describe('AppearanceProvider', () => {
    let ctx: ReturnType<typeof useAppearance>;
    function Probe() { ctx = useAppearance(); return null; }
    let container: HTMLDivElement;
    let root: Root;
    const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
    const render = async () => {
        await act(async () => { root.render(<MemoryRouter><AppearanceProvider><Probe /></AppearanceProvider></MemoryRouter>); });
        await flush();
    };
    const setAuth = async (u: User | null) => {
        auth.status = u ? 'authenticated' : 'unauthenticated';
        auth.user = u;
        await render();
    };
    const choose = async (p: Partial<Appearance>) => { await act(async () => { ctx.setAppearance(p); }); await flush(); };
    const A_PREFS = { ...DEFAULT_APPEARANCE, scheme: 'dark' as const, style: 'glass' as const };
    const B_PREFS = { ...DEFAULT_APPEARANCE, scheme: 'light' as const, style: 'minimal' as const, accent: 'rose' as const };

    beforeEach(() => {
        auth.status = 'unauthenticated';
        auth.user = null;
        auth.setUser.mockReset();
        auth.setUser.mockImplementation((u: User) => { auth.user = u; });
        apiMock.put.mockReset().mockResolvedValue({ data: {} });
        adminMock.put.mockReset().mockResolvedValue({ data: {} });
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => { act(() => root.unmount()); container.remove(); });

    it('гость: выбор только на устройстве и сразу на <html>', async () => {
        await render();
        await choose({ scheme: 'dark', style: 'soft' });
        expect(snapshot()).toMatchObject({ dark: true, style: 'soft' });
        expect(JSON.parse(localStorage.getItem(GUEST_KEY)!).style).toBe('soft');
        expect(apiMock.put).not.toHaveBeenCalled();
    });

    it('A → выход → B: у каждого свои настройки, после выхода — гостевые', async () => {
        await render();
        await choose({ scheme: 'light' });                       // гость выбрал светлую
        await setAuth({ id: 1, appearance: A_PREFS });
        expect(snapshot()).toMatchObject({ dark: true, style: 'glass' });
        expect(localStorage.getItem(GUEST_KEY)).toContain('"light"'); // гостевые не тронуты
        await setAuth(null);
        expect(snapshot()).toMatchObject({ dark: false, style: null });
        await setAuth({ id: 2, appearance: B_PREFS });
        expect(snapshot()).toMatchObject({ dark: false, style: 'minimal', accent: 'rose' });
        expect(apiMock.put).not.toHaveBeenCalled();             // ничего не перезаписано
    });

    it('перезагрузка после выхода: в активном ключе настройки аккаунта → гостевые', async () => {
        localStorage.setItem(ACTIVE_KEY, JSON.stringify(A_PREFS));
        localStorage.setItem('mathlingo.appearance.owner', 'account');
        localStorage.setItem(GUEST_KEY, JSON.stringify({ ...DEFAULT_APPEARANCE, scheme: 'light' }));
        await setAuth(null);   // свежий провайдер, сессии нет
        expect(snapshot()).toMatchObject({ dark: false, style: null });
        expect(localStorage.getItem('mathlingo.appearance.owner')).toBe('guest');
    });

    it('перезагрузка вошедшего: свои настройки не сбрасываются', async () => {
        localStorage.setItem(ACTIVE_KEY, JSON.stringify(A_PREFS));
        localStorage.setItem('mathlingo.appearance.owner', 'account');
        await setAuth({ id: 1, appearance: A_PREFS });
        expect(snapshot()).toMatchObject({ dark: true, style: 'glass' });
    });

    it('смена аккаунта без выхода применяет настройки нового', async () => {
        await setAuth({ id: 1, appearance: A_PREFS });
        await setAuth({ id: 2, appearance: B_PREFS });
        expect(snapshot()).toMatchObject({ style: 'minimal' });
    });

    it('изменение вошедшим уходит в аккаунт, но не в ключ гостя', async () => {
        await setAuth({ id: 1, appearance: null });
        await choose({ style: 'minimal', scheme: 'dark' });
        expect(apiMock.put).toHaveBeenLastCalledWith('/api/me/appearance', expect.objectContaining({ style: 'minimal' }));
        expect(localStorage.getItem(GUEST_KEY)).toBeNull();
        expect(localStorage.getItem('mathlingo.theme')).toBeNull();   // и в прежний ключ тоже
        await setAuth(null);
        expect(snapshot().style).toBeNull();
    });

    it('явный выбор гостя переносится в пустой аккаунт; без выбора — не пишется', async () => {
        await render();
        await setAuth({ id: 1, appearance: null });
        expect(apiMock.put).not.toHaveBeenCalled();
        await setAuth(null);
        await choose({ accent: 'teal', style: 'glass' });
        await setAuth({ id: 2, appearance: null });
        // Экспериментальный стиль гостя в аккаунт не переносится — только явным выбором.
        expect(apiMock.put).toHaveBeenCalledWith('/api/me/appearance', expect.objectContaining({ accent: 'teal', style: 'classic' }));
        expect(snapshot().style).toBeNull();
    });

    it('админка: настройки сотрудника, после ухода — ученика', async () => {
        await setAuth({ id: 1, appearance: A_PREFS });
        await act(async () => { ctx.enterStaff(7, B_PREFS, (a) => adminMock.put('/admin/me/appearance', a)); });
        await flush();
        expect(snapshot().style).toBe('minimal');
        await choose({ style: 'soft' });
        expect(adminMock.put).toHaveBeenLastCalledWith('/admin/me/appearance', expect.objectContaining({ style: 'soft' }));
        expect(apiMock.put).not.toHaveBeenCalled();
        await act(async () => { ctx.leaveStaff(); });
        await flush();
        expect(snapshot().style).toBe('glass');
    });

    it('сброс возвращает Classic и «как в системе»', async () => {
        await render();
        await choose({ style: 'glass', accent: 'rose', motion: 'reduced' });
        await act(async () => { ctx.reset(); });
        await flush();
        expect(ctx.appearance).toEqual(DEFAULT_APPEARANCE);
        expect(snapshot()).toMatchObject({ style: null, accent: null, motion: false });
    });
});
