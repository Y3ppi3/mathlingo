// Регрессионные тесты BUG-001 (куда ведёт логотип) и BUG-002 (аватар после
// входа). Рендерим настоящие AuthProvider + Navbar + роутер в jsdom; сеть
// подменяется на уровне общего axios-инстанса api и fetch (выход).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../../api/studentApi', () => ({ api: apiMock }));

import Navbar from './Navbar';
import { AuthProvider, useAuth, type AuthUser } from '../../context/AuthContext';
import { useUser } from '../../hooks/useUser';
import { LocaleProvider } from '../../i18n/LocaleProvider';
import { AppearanceProvider } from '../../appearance/AppearanceProvider';
import { changeLocale } from '../../i18n/config';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALICE: AuthUser = { id: 1, username: 'alice', email: 'alice@example.com', avatarId: 5, level: 'student' };
const BOB: AuthUser = { id: 2, username: 'bob', email: 'bob@example.com', avatarId: null, level: 'school' };
const CAROL: AuthUser = { id: 3, username: 'carol', email: 'carol@example.com', avatarId: 12, level: 'school' };

// «Сервер»: текущая сессия по куке. null — куки нет / истекла (401).
let session: AuthUser | null = null;
// Если задан — следующий GET /api/me повиснет до ручного resolve.
let pendingMe: { resolve: () => void } | null = null;

function unauthorized() {
    return Object.assign(new Error('401'), { response: { status: 401, data: { detail: 'Not authenticated' } } });
}

function meResponse() {
    return session ? Promise.resolve({ data: { ...session } }) : Promise.reject(unauthorized());
}

let location = '';
let auth: ReturnType<typeof useAuth>;
let userApi: ReturnType<typeof useUser>;

function Probe() {
    location = useLocation().pathname;
    auth = useAuth();
    userApi = useUser();
    return null;
}

let container: HTMLDivElement;
let root: Root;

async function flush() {
    // Несколько тиков: промисы axios-мока → setState → ре-рендер.
    for (let i = 0; i < 5; i++) {
        await act(async () => { await Promise.resolve(); });
    }
}

async function mount(path: string) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root.render(
            <MemoryRouter initialEntries={[path]}>
                <AuthProvider>
                <AppearanceProvider>
                    <LocaleProvider>
                        <Navbar />
                        <Routes>
                            <Route path="*" element={<Probe />} />
                        </Routes>
                    </LocaleProvider>
                </AppearanceProvider>
                </AuthProvider>
            </MemoryRouter>,
        );
    });
    await flush();
}

const logo = () => container.querySelector('nav [data-testid="brand-logo"]') as HTMLAnchorElement;
const avatarButton = () => container.querySelector('nav button[aria-label="Меню профиля"]') as HTMLButtonElement | null;
const avatarImg = () => avatarButton()?.querySelector('img') ?? null;

async function click(el: Element) {
    await act(async () => {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });
    await flush();
}

async function loginAs(user: AuthUser) {
    session = user; // POST /api/login/ выставил куку
    let ok = false;
    await act(async () => { ok = await auth.login(); });
    await flush();
    return ok;
}

beforeEach(() => {
    session = null;
    pendingMe = null;
    localStorage.clear();
    sessionStorage.clear();
    apiMock.get.mockImplementation((url: string) => {
        if (url !== '/api/me') return Promise.reject(new Error(`unexpected GET ${url}`));
        if (pendingMe) {
            return new Promise((resolve, reject) => {
                pendingMe!.resolve = () => { meResponse().then(resolve, reject); };
            });
        }
        return meResponse();
    });
    apiMock.put.mockImplementation((url: string, body: { avatarId?: number | null; username?: string; locale?: string }) => {
        if (url === '/api/me/locale' && session) {
            session = { ...session, locale: body.locale };
            return Promise.resolve({ data: { locale: body.locale } });
        }
        if (url !== '/api/me/update' || !session) return Promise.reject(unauthorized());
        session = { ...session, ...body };
        // Как бэкенд: без level, с лишним message.
        const { level: _level, ...rest } = session;
        void _level;
        return Promise.resolve({ data: { ...rest, message: 'ok' } });
    });
    vi.stubGlobal('fetch', vi.fn(async () => { session = null; return new Response('{}'); }));
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

describe('BUG-001: логотип в шапке', () => {
    it('NAV-001: гость — логотип ведёт на /', async () => {
        await mount('/login');
        expect(logo().getAttribute('href')).toBe('/');
        await click(logo());
        expect(location).toBe('/');
    });

    it('NAV-002: вошедший пользователь — логотип ведёт на /dashboard', async () => {
        session = ALICE;
        await mount('/');
        expect(logo().getAttribute('href')).toBe('/dashboard');
        await click(logo());
        expect(location).toBe('/dashboard');
    });

    it('NAV-003: с другой страницы приложения — на /dashboard', async () => {
        session = ALICE;
        await mount('/games/leaderboard');
        await click(logo());
        expect(location).toBe('/dashboard');
    });

    it('NAV-004: после выхода логотип снова ведёт на /', async () => {
        session = ALICE;
        await mount('/games');
        await act(async () => { await auth.logout(); });
        await flush();
        expect(location).toBe('/login');
        expect(logo().getAttribute('href')).toBe('/');
        await click(logo());
        expect(location).toBe('/');
    });

    it('NAV-005: пока сессия проверяется, клик по логотипу никуда не уводит', async () => {
        session = ALICE;
        pendingMe = { resolve: () => {} };
        await mount('/games');
        expect(auth.status).toBe('loading');
        await click(logo());
        expect(location).toBe('/games');

        await act(async () => { pendingMe!.resolve(); });
        await flush();
        expect(logo().getAttribute('href')).toBe('/dashboard');
    });

    it('NAV-006: истёкшая сессия не считается действующей, даже если в localStorage остался старый профиль', async () => {
        localStorage.setItem('mathlingo_user_data', JSON.stringify(ALICE));
        localStorage.setItem('user_id', '1');
        localStorage.setItem('user_username', 'alice');
        session = null; // кука истекла
        pendingMe = { resolve: () => {} };
        await mount('/');
        // Раньше по кешу сразу ставилось isAuthenticated=true.
        expect(auth.isAuthenticated).toBeNull();
        expect(avatarButton()).toBeNull();

        await act(async () => { pendingMe!.resolve(); });
        await flush();
        expect(auth.isAuthenticated).toBe(false);
        expect(logo().getAttribute('href')).toBe('/');
        expect(avatarButton()).toBeNull();
        // Персональные данные прошлой сессии вычищены из браузера.
        expect(localStorage.getItem('mathlingo_user_data')).toBeNull();
        expect(localStorage.getItem('user_username')).toBeNull();
    });
});

describe('BUG-002: аватар пользователя', () => {
    it('AVT-001: после входа сразу показывается аватар, без перезагрузки', async () => {
        await mount('/login');
        expect(await loginAs(ALICE)).toBe(true);
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/5.png');
        expect(logo().getAttribute('href')).toBe('/dashboard');
    });

    it('AVT-001: ответ /api/login/ ({message}) не попадает в профиль', async () => {
        await mount('/login');
        await loginAs(ALICE);
        expect(auth.user).toEqual(ALICE);
        expect(avatarButton()?.textContent).not.toContain('П');
    });

    it('AVT-002: без аватара — инициал вместо картинки', async () => {
        await mount('/login');
        await loginAs(BOB);
        expect(avatarImg()).toBeNull();
        expect(avatarButton()?.textContent).toBe('B');
    });

    it('AVT-003: пока сессия проверяется — скелетон, а не кнопки входа или заглушка', async () => {
        session = ALICE;
        pendingMe = { resolve: () => {} };
        await mount('/dashboard');
        expect(container.querySelector('nav .animate-pulse')).not.toBeNull();
        expect(avatarButton()).toBeNull();
        expect(container.querySelector('nav a[href="/login"]')).toBeNull();

        await act(async () => { pendingMe!.resolve(); });
        await flush();
        expect(container.querySelector('nav .animate-pulse')).toBeNull();
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/5.png');
    });

    it('AVT-003: повторный вход из активной сессии — скелетон, пока грузится новый профиль', async () => {
        session = ALICE;
        await mount('/dashboard');
        session = CAROL;
        pendingMe = { resolve: () => {} };
        let done: Promise<boolean> = Promise.resolve(false);
        await act(async () => { done = auth.login(); });
        expect(container.querySelector('nav .animate-pulse')).not.toBeNull();
        expect(avatarImg()).toBeNull(); // старый аватар alice не показывается
        await act(async () => { pendingMe!.resolve(); await done; });
        await flush();
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/12.png');
    });

    it('AVT-004: картинка не загрузилась — безопасный фолбэк на инициал', async () => {
        session = ALICE;
        await mount('/dashboard');
        await act(async () => { avatarImg()!.dispatchEvent(new Event('error')); });
        expect(avatarImg()).toBeNull();
        expect(avatarButton()?.textContent).toBe('A');
    });

    it('AVT-005: «перезагрузка» /dashboard — аватар на месте', async () => {
        session = ALICE;
        await mount('/dashboard');
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/5.png');
    });

    it('AVT-006: после выхода профиль и аватар очищены', async () => {
        session = ALICE;
        await mount('/dashboard');
        await act(async () => { await auth.logout(); });
        await flush();
        expect(auth.user).toBeNull();
        expect(userApi.user).toBeNull();
        expect(avatarButton()).toBeNull();
        expect(localStorage.getItem('mathlingo_user_data')).toBeNull();
    });

    it('AVT-007: вход в другой аккаунт показывает его аватар, а не прошлый', async () => {
        await mount('/login');
        await loginAs(ALICE);
        await act(async () => { await auth.logout(); });
        await flush();
        await loginAs(CAROL);
        expect(auth.user?.username).toBe('carol');
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/12.png');
    });

    it('AVT-007: истёкшая сессия + вход другим аккаунтом — без чужих данных', async () => {
        await mount('/login');
        await loginAs(ALICE);
        session = null; // кука истекла без logout
        await act(async () => { await auth.refreshAuth(); });
        await flush();
        expect(avatarButton()).toBeNull();
        await loginAs(CAROL);
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/12.png');
    });

    it('AVT-008: смена аватара сразу видна в шапке', async () => {
        session = ALICE;
        await mount('/profile/settings');
        await act(async () => { await userApi.updateUserProfile({ avatarId: 7 }); });
        await flush();
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/7.png');
        // level из профиля не потерян (в ответе PUT его нет).
        expect(auth.user?.level).toBe('student');
    });

    it('AVT-009: снятие аватара — инициал вместо картинки', async () => {
        session = ALICE;
        await mount('/profile/settings');
        await act(async () => { await userApi.updateUserProfile({ avatarId: null }); });
        await flush();
        expect(avatarImg()).toBeNull();
        expect(avatarButton()?.textContent).toBe('A');
    });

    it('AVT-010: переходы между страницами не теряют аватар и не плодят запросы', async () => {
        session = ALICE;
        await mount('/dashboard');
        const link = Array.from(container.querySelectorAll('nav a')).find((a) => a.textContent?.includes('Игры'))!;
        await click(link);
        expect(location).toBe('/games');
        await click(logo());
        expect(location).toBe('/dashboard');
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/5.png');
        expect(apiMock.get.mock.calls.filter(([url]) => url === '/api/me')).toHaveLength(1);
    });

    it('ответ /api/me, пришедший после выхода, не возвращает профиль', async () => {
        session = ALICE;
        pendingMe = { resolve: () => {} };
        await mount('/dashboard');
        const late = pendingMe;
        pendingMe = null;
        await act(async () => { await auth.logout(); });
        session = ALICE; // даже если сервер ответил бы профилем
        await act(async () => { late!.resolve(); });
        await flush();
        expect(auth.user).toBeNull();
        expect(auth.status).toBe('unauthenticated');
    });
});

describe('Синхронизация сессии', () => {
    it('AVT-007: вход другим аккаунтом в другой вкладке — эта вкладка показывает новый профиль', async () => {
        session = ALICE;
        await mount('/dashboard');
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/5.png');
        // «Другая вкладка»: отдельный экземпляр канала, как в браузере.
        session = CAROL;
        const other = new BroadcastChannel('mathlingo-auth');
        other.postMessage('changed');
        other.close();
        await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
        await flush();
        expect(auth.user?.username).toBe('carol');
        expect(avatarImg()?.getAttribute('src')).toBe('/avatars/12.png');
    });

    it('NAV-006: 401 посреди работы (без перезагрузки) — шапка переходит в режим гостя', async () => {
        session = ALICE;
        await mount('/games');
        expect(logo().getAttribute('href')).toBe('/dashboard');
        session = null; // кука истекла
        const { notifySessionExpired } = await import('../../context/authSignal');
        await act(async () => { notifySessionExpired(); });
        await flush();
        expect(auth.status).toBe('unauthenticated');
        expect(logo().getAttribute('href')).toBe('/');
        expect(avatarButton()).toBeNull();
    });
});

describe('Очистка устаревшего хранилища', () => {
    it('при старте удаляет старый кеш профиля даже у действующей сессии и сохраняет настройки', async () => {
        localStorage.setItem('mathlingo_user_data', JSON.stringify(ALICE));
        localStorage.setItem('user_email', 'alice@example.com');
        localStorage.setItem('userId', '1');
        localStorage.setItem('theme', 'dark');
        localStorage.setItem('mathlingo.locale', 'en');
        session = ALICE;
        await mount('/dashboard');
        expect(auth.status).toBe('authenticated');
        expect(localStorage.getItem('mathlingo_user_data')).toBeNull();
        expect(localStorage.getItem('user_email')).toBeNull();
        expect(localStorage.getItem('userId')).toBeNull();
        expect(localStorage.getItem('theme')).toBe('dark');
        expect(localStorage.getItem('mathlingo.locale')).toBe('en');
    });

    it('профиль не записывается в storage ни после входа, ни после смены аватара', async () => {
        await mount('/login');
        await loginAs(ALICE);
        await act(async () => { await userApi.updateUserProfile({ avatarId: 7 }); });
        const dump = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
        expect(dump).not.toContain('alice@example.com');
        expect(dump).not.toContain('"avatarId"');
    });
});

describe('Язык интерфейса в меню профиля', () => {
    afterEach(async () => { await changeLocale('ru'); });

    it('LNG-001: смена языка не меняет маршрут и сессию, сохраняется в аккаунте', async () => {
        session = ALICE;
        await mount('/exam');
        await click(avatarButton()!);
        await click(container.querySelector('[data-testid="usermenu-language"]')!);
        await click(container.querySelector('[data-testid="usermenu-language-en"]')!);
        await vi.waitFor(() => expect(document.documentElement.lang).toBe('en'));
        await flush();
        expect(location).toBe('/exam');
        expect(auth.status).toBe('authenticated');
        expect(auth.user?.id).toBe(ALICE.id);
        expect(apiMock.put).toHaveBeenCalledWith('/api/me/locale', { locale: 'en' });
        expect(container.querySelector('nav')!.textContent).toContain('Games');
        // Повторный вход тем же аккаунтом (новая сессия) — язык из аккаунта.
        expect(session?.locale).toBe('en');
    });

    it('LNG-002: язык не записывает профиль в storage', async () => {
        session = BOB;
        await mount('/dashboard');
        await click(avatarButton()!);
        await click(container.querySelector('[data-testid="usermenu-language"]')!);
        await click(container.querySelector('[data-testid="usermenu-language-de"]')!);
        await flush();
        // Только настройки (язык, тема/оформление) — без данных профиля.
        const SETTINGS = ['theme', 'mathlingo.theme', 'mathlingo.appearance', 'mathlingo.appearance.owner'];
        expect(Object.keys(localStorage).filter((k) => !SETTINGS.includes(k))).toEqual(['mathlingo.locale']);
        expect(Object.keys(JSON.parse(localStorage.getItem('mathlingo.appearance') ?? '{}')).sort())
            .toEqual(['accent', 'motion', 'scheme', 'style', 'transparency']);
        expect(['guest', 'account', null]).toContain(localStorage.getItem('mathlingo.appearance.owner'));
        expect(JSON.stringify({ ...localStorage })).not.toContain(BOB.email);
    });
});

describe('Меню профиля', () => {
    const menuOpen = () => !!container.querySelector('[data-testid="usermenu-language"]');
    async function press(el: Element, type: 'mousedown' | 'click') {
        await act(async () => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })); });
        await flush();
    }

    it('MENU-001: повторное нажатие на аватар закрывает меню', async () => {
        session = ALICE;
        await mount('/dashboard');
        await click(avatarButton()!);
        expect(menuOpen()).toBe(true);
        expect(avatarButton()!.getAttribute('aria-expanded')).toBe('true');
        // Как в браузере: mousedown, затем click по той же кнопке.
        await press(avatarButton()!, 'mousedown');
        await press(avatarButton()!, 'click');
        expect(menuOpen()).toBe(false);
        expect(avatarButton()!.getAttribute('aria-expanded')).toBe('false');
    });

    it('MENU-002: Escape и клик снаружи закрывают меню', async () => {
        session = ALICE;
        await mount('/dashboard');
        await click(avatarButton()!);
        await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
        expect(menuOpen()).toBe(false);
        await click(avatarButton()!);
        await press(document.body, 'mousedown');
        expect(menuOpen()).toBe(false);
    });
});
