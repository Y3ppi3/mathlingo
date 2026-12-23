// Синхронизация языка с аккаунтом. useAuth и api подменены: проверяем только
// логику провайдера (приоритеты, очередь PUT, смена аккаунта).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type User = { id: number; locale?: string | null };
const auth = vi.hoisted(() => ({
    status: 'unauthenticated' as 'loading' | 'authenticated' | 'unauthenticated',
    user: null as User | null,
    setUser: vi.fn(),
}));
const apiMock = vi.hoisted(() => ({ put: vi.fn() }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../api/studentApi', () => ({ api: apiMock }));

import { LocaleProvider } from './LocaleProvider';
import { useLocale } from './localeContext';
import { changeLocale } from './config';
import { LOCALE_STORAGE_KEY, type Locale } from './locales';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let ctx: ReturnType<typeof useLocale>;
function Probe() { ctx = useLocale(); return <span data-testid="lang">{ctx.locale}</span>; }

let container: HTMLDivElement;
let root: Root;
async function flush() { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); }
async function render() {
    await act(async () => { root.render(<LocaleProvider><Probe /></LocaleProvider>); });
    await flush();
}
async function login(user: User) {
    auth.status = 'authenticated';
    auth.user = user;
    await render();
}
async function choose(l: Locale) {
    await act(async () => { ctx.setLocale(l); });
    await flush();
}

beforeEach(async () => {
    localStorage.clear();
    auth.status = 'unauthenticated';
    auth.user = null;
    auth.setUser.mockReset();
    auth.setUser.mockImplementation((u: User) => { auth.user = u; });
    apiMock.put.mockReset();
    apiMock.put.mockResolvedValue({ data: {} });
    await changeLocale('ru');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('LocaleProvider', () => {
    it('гость: выбор сохраняется только на устройстве и меняет <html lang>', async () => {
        await render();
        await choose('de');
        expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('de');
        // Первая загрузка языка — динамический import чанка перевода.
        await vi.waitFor(() => expect(document.documentElement.lang).toBe('de'));
        expect(apiMock.put).not.toHaveBeenCalled();
    });

    it('вход: применяется язык аккаунта', async () => {
        await render();
        await login({ id: 1, locale: 'en' });
        expect(ctx.locale).toBe('en');
        await vi.waitFor(() => expect(document.documentElement.lang).toBe('en'));
        expect(apiMock.put).not.toHaveBeenCalled();
    });

    it('явный выбор гостя побеждает язык аккаунта и записывается в него', async () => {
        await render();
        await choose('zh-Hans');
        await login({ id: 1, locale: 'en' });
        expect(ctx.locale).toBe('zh-Hans');
        expect(apiMock.put).toHaveBeenCalledWith('/api/me/locale', { locale: 'zh-Hans' });
    });

    it('у аккаунта нет языка и на устройстве ничего не выбрано — остаётся текущий, без записи', async () => {
        await render();
        await login({ id: 1, locale: null });
        expect(ctx.locale).toBe('ru');
        expect(apiMock.put).not.toHaveBeenCalled();
    });

    it('выбор гостя пережил перезагрузку (только на устройстве) — записывается в аккаунт без языка', async () => {
        localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
        await changeLocale('en');
        await render();
        await login({ id: 1, locale: null });
        expect(ctx.locale).toBe('en');
        expect(apiMock.put).toHaveBeenCalledWith('/api/me/locale', { locale: 'en' });
    });

    it('язык аккаунта важнее сохранённого на устройстве', async () => {
        localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
        await render();
        await login({ id: 1, locale: 'de' });
        expect(ctx.locale).toBe('de');
        expect(apiMock.put).not.toHaveBeenCalled();
    });

    it('быстрые переключения: запросы по очереди, последним уходит последний выбор', async () => {
        await login({ id: 1, locale: 'ru' });
        const order: string[] = [];
        apiMock.put.mockImplementation(async (_url: string, body: { locale: string }) => {
            order.push(`start:${body.locale}`);
            await Promise.resolve();
            order.push(`end:${body.locale}`);
            return { data: {} };
        });
        await act(async () => { ctx.setLocale('en'); ctx.setLocale('de'); ctx.setLocale('zh-Hans'); });
        await flush();
        expect(order).toEqual(['start:en', 'end:en', 'start:de', 'end:de', 'start:zh-Hans', 'end:zh-Hans']);
        expect(ctx.locale).toBe('zh-Hans');
        expect(auth.user!.locale).toBe('zh-Hans');
    });

    it('смена аккаунта применяет язык нового аккаунта', async () => {
        await login({ id: 1, locale: 'en' });
        await login({ id: 2, locale: 'de' });
        expect(ctx.locale).toBe('de');
    });

    it('смена аккаунта во время сохранения языка: язык нового аккаунта применяется после запроса', async () => {
        await login({ id: 1, locale: 'ru' });
        let release!: () => void;
        apiMock.put.mockImplementationOnce(() => new Promise((r) => { release = () => r({ data: {} }); }));
        await choose('en');
        await login({ id: 2, locale: 'de' });
        expect(ctx.locale).toBe('en');
        await act(async () => { release(); });
        await flush();
        expect(ctx.locale).toBe('de');
    });

    it('ошибка сохранения в аккаунте не откатывает выбор на устройстве', async () => {
        await login({ id: 1, locale: 'ru' });
        apiMock.put.mockRejectedValueOnce(new Error('network'));
        await choose('de');
        expect(ctx.locale).toBe('de');
        expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('de');
    });
});
