// Гонка выхода: /api/me, начатый пока идёт POST /api/logout/, не должен
// вернуть профиль после выхода.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const apiMock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/studentApi', () => ({ api: apiMock }));

import { AuthProvider, useAuth } from './AuthContext';

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
}

let auth: ReturnType<typeof useAuth>;
function Probe() {
    auth = useAuth();
    return null;
}
/** Как LogoutPage: выход в эффекте — срабатывает раньше эффекта провайдера. */
function LogoutOnMount() {
    const { logout } = useAuth();
    useEffect(() => { void logout(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return null;
}

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    apiMock.get.mockReset();
});

describe('AuthContext: выход', () => {
    it('ответ /api/me, пришедший после выхода, не восстанавливает профиль', async () => {
        const me = deferred<{ data: unknown }>();
        apiMock.get.mockReturnValue(me.promise);
        const logoutPost = deferred<Response>();
        vi.stubGlobal('fetch', vi.fn(() => logoutPost.promise));

        await act(async () => {
            root.render(
                <MemoryRouter initialEntries={['/logout']}>
                    <AuthProvider>
                        <LogoutOnMount />
                        <Probe />
                    </AuthProvider>
                </MemoryRouter>,
            );
        });
        // Проверка сессии стартовала уже ПОСЛЕ начала выхода.
        expect(apiMock.get).toHaveBeenCalledWith('/api/me');

        await act(async () => { logoutPost.resolve(new Response(null, { status: 200 })); });
        expect(auth.status).toBe('unauthenticated');

        // Сервер успел ответить на /api/me до отзыва сессии, но ответ опоздал.
        await act(async () => { me.resolve({ data: { id: 1, username: 'alice', email: 'a@example.com' } }); });
        expect(auth.user).toBeNull();
        expect(auth.status).toBe('unauthenticated');
    });
});
