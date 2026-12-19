// Кнопка «Сообщить об ошибке» и центр уведомлений: безопасный контекст,
// ловушка для ботов, вывод данных сервера только как текста, внутренние ссылки.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => ({
    sendFeedback: vi.fn(), fetchNotifications: vi.fn(), markNotificationRead: vi.fn(), markAllNotificationsRead: vi.fn(),
}));
vi.mock('../../api/platformApi', () => apiMock);

import FeedbackButton from './FeedbackButton';
import NotificationBell from '../notifications/NotificationBell';
import MaintenanceBanner from '../notifications/MaintenanceBanner';
import { MAINTENANCE_EVENT } from '../../api/events';
import { changeLocale } from '../../i18n/config';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const q = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function flush() { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); }

beforeEach(async () => {
    Object.values(apiMock).forEach((m) => m.mockReset());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await changeLocale('ru');
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('FeedbackButton', () => {
    it('отправляет категорию, текст и только безопасный контекст', async () => {
        apiMock.sendFeedback.mockResolvedValue({ id: 1, status: 'new' });
        window.history.pushState({}, '', '/exam?token=secret-reset-token');
        await act(async () => { root.render(<FeedbackButton refType="exam_task" refId={7} />); });
        await act(async () => { q('feedback-open')!.click(); });
        const ta = q('feedback-message') as HTMLTextAreaElement;
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
            setter.call(ta, 'В ответе ошибка');
            ta.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => { q('feedback-send')!.click(); });
        await flush();
        const body = apiMock.sendFeedback.mock.calls[0][0];
        expect(body).toMatchObject({ category: 'math_error', message: 'В ответе ошибка', ref_type: 'exam_task', ref_id: '7' });
        expect(body.context.page).toBe('/exam');
        expect(JSON.stringify(body)).not.toContain('secret-reset-token');
        expect(Object.keys(body.context).sort()).toEqual(['device', 'locale', 'page', 'theme']);
        expect(body.website).toBeUndefined();
        expect(q('feedback-sent')).not.toBeNull();
        window.history.pushState({}, '', '/');
    });
});

describe('NotificationBell', () => {
    it('показывает число непрочитанных, текст — только как текст, внешние ссылки не превращаются в ссылки', async () => {
        apiMock.fetchNotifications.mockResolvedValue({
            unread: 2,
            items: [
                { id: 1, kind: 'assignment_new', params: { title: '<b>Дроби</b>' }, link: '/learning', read: false, created_at: '2026-12-19T10:00:00' },
                { id: 2, kind: 'feedback_reply', params: { feedback_id: 3, text: '<img src=x onerror=alert(1)>Спасибо' }, link: 'https://evil.example', read: false, created_at: '2026-12-19T11:00:00' },
            ],
        });
        apiMock.markNotificationRead.mockResolvedValue({ ok: true });
        await act(async () => { root.render(<MemoryRouter><NotificationBell /></MemoryRouter>); });
        await flush();
        expect(q('notifications-badge')!.textContent).toBe('2');
        await act(async () => { q('notifications-button')!.click(); });
        await flush();
        const panel = q('notifications-panel')!;
        expect(panel.querySelector('img, b')).toBeNull();
        expect(panel.textContent).toContain('<b>Дроби</b>');
        const links = [...panel.querySelectorAll('a')].map((a) => a.getAttribute('href'));
        expect(links).toEqual(['/learning']);
        await act(async () => { (panel.querySelectorAll('[data-testid="notification-item"] button')[0] as HTMLElement).click(); });
        expect(apiMock.markNotificationRead).toHaveBeenCalledWith(2);
        expect(q('notifications-badge')!.textContent).toBe('1');
    });
});

describe('MaintenanceBanner', () => {
    it('появляется по событию режима обслуживания', async () => {
        await act(async () => { root.render(<MaintenanceBanner />); });
        expect(q('maintenance-banner')).toBeNull();
        await act(async () => { window.dispatchEvent(new CustomEvent(MAINTENANCE_EVENT)); });
        expect(q('maintenance-banner')).not.toBeNull();
    });
});
