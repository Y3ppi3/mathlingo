// Ошибки админского API доходят до catch; reauth_required → диалог → повтор
// запроса; вход сотрудника с MFA — второй шаг.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi, unwrap, AdminApiError } from '../../api/adminApi';
import { registerReauthHandler } from './reauth';
import AdminLogin from '../../pages/AdminLogin';
import { changeLocale } from '../../i18n/config';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const fail = (config: InternalAxiosRequestConfig, status: number, data: unknown) => {
    throw new AxiosError(`HTTP ${status}`, 'ERR_BAD_RESPONSE', config, null,
        { data, status, statusText: '', headers: {}, config } as never);
};
const original = adminApi.defaults.adapter;
afterEach(() => { adminApi.defaults.adapter = original; vi.unstubAllGlobals(); });

describe('админский API', () => {
    it('unwrap: 4xx — исключение с текстом detail, а не «успешные» данные', async () => {
        adminApi.defaults.adapter = (async (c) => fail(c, 409, { detail: 'Этот элемент нельзя повторить' })) as AxiosAdapter;
        const err = (await unwrap(adminApi.get('/admin/x')).catch((e: unknown) => e)) as AdminApiError;
        expect(err).toBeInstanceOf(AdminApiError);
        expect(err.message).toBe('Этот элемент нельзя повторить');
        expect(err.response.status).toBe(409);
    });

    it('reauth_required: подтверждение входа и один повтор; отказ — ошибка', async () => {
        const calls: string[] = [];
        let reauthed = false;
        adminApi.defaults.adapter = (async (c) => {
            calls.push(c.url!);
            if (c.url === '/admin/sensitive' && !reauthed) return fail(c, 403, { detail: { code: 'reauth_required' } });
            return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config: c };
        }) as AxiosAdapter;
        const off = registerReauthHandler(async () => { reauthed = true; return true; });
        await expect(unwrap(adminApi.post('/admin/sensitive', {}))).resolves.toEqual({ ok: true });
        off();
        reauthed = false;
        const off2 = registerReauthHandler(async () => false);
        await expect(unwrap(adminApi.post('/admin/sensitive', {}))).rejects.toBeInstanceOf(AdminApiError);
        off2();
        expect(calls.filter((u) => u === '/admin/sensitive').length).toBe(3);
    });
});

describe('вход сотрудника', () => {
    let container: HTMLDivElement;
    let root: Root;
    beforeEach(async () => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        await changeLocale('ru');
    });
    afterEach(() => { act(() => root.unmount()); container.remove(); });

    const type = (el: HTMLInputElement, v: string) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    it('пароль верен, включена MFA — второй шаг; неверный код — понятная ошибка', async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(new Response(JSON.stringify({ mfa_required: true }), { status: 200 }))
            .mockResolvedValueOnce(new Response(JSON.stringify({ detail: { code: 'mfa_invalid_code' } }), { status: 401 }));
        vi.stubGlobal('fetch', fetchMock);
        await act(async () => { root.render(<MemoryRouter><AdminLogin /></MemoryRouter>); });
        await act(async () => {
            type(container.querySelector('#admin-email')!, 'a@example.com');
            type(container.querySelector('#admin-password')!, 'secret-password');
        });
        await act(async () => { container.querySelector('form')!.requestSubmit(); });
        expect(container.querySelector('[data-testid="admin-mfa-step"]')).not.toBeNull();
        await act(async () => { type(container.querySelector('#admin-mfa-code')!, '123456'); });
        await act(async () => { container.querySelector('form')!.requestSubmit(); });
        expect(fetchMock.mock.calls[1][0]).toContain('/admin/login/mfa');
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ code: '123456' });
        expect(container.textContent).toContain('Неверный или уже использованный код');
    });
});
