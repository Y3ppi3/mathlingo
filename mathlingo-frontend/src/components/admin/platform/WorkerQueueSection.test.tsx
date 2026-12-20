// «Система» → фоновая генерация: предупреждение «воркер не запущен», живой
// воркер, отмена задания в работе и повтор упавшего — через API, с подтверждением.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => ({ platformAdmin: { queue: vi.fn(), retryItem: vi.fn(), cancelItem: vi.fn() } }));
vi.mock('../../../api/aiAdminApi', () => apiMock);

import WorkerQueueSection from './WorkerQueueSection';
import { changeLocale } from '../../../i18n/config';
import type { QueueStatus } from '../../../api/aiAdminApi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
async function flush() { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); }
const btn = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label);

const base: QueueStatus = {
    workers: [], workers_ready: 0, heartbeat_ttl_s: 120,
    counts: { pending: 3, processing: 0, ready: 0, failed: 0, cancelled: 0 },
    oldest_pending_age_s: 400,
    stats_24h: { finished: 0, ready: 0, failed: 0, cancelled: 0, avg_s: null, max_s: null },
    running: [], failed: [], attention: true,
};
const item = (over: Partial<QueueStatus['running'][number]>) => ({
    id: 5, order_id: 2, status: 'processing', attempts: 1, failure_reason: null, locked_by: 'h:1:a',
    locked_until: null, cancel_requested: false, started_at: '2026-12-19T10:00:00', finished_at: null, retryable: true, ...over,
});

beforeEach(async () => {
    Object.values(apiMock.platformAdmin).forEach((m) => m.mockReset());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await changeLocale('ru');
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

describe('WorkerQueueSection', () => {
    it('нет воркеров, но есть задания — предупреждает, без выдуманных чисел', async () => {
        apiMock.platformAdmin.queue.mockResolvedValue(base);
        await act(async () => { root.render(<WorkerQueueSection />); });
        await flush();
        expect(container.textContent).toContain('Воркер не запущен');
        expect(container.textContent).toContain('Воркеров на связи нет');
        expect(container.textContent).toContain('среднее время —');
    });

    it('воркер на связи, но ждёт миграций — не «работает», а объясняет почему', async () => {
        apiMock.platformAdmin.queue.mockResolvedValue({
            ...base, attention: true, workers_ready: 0,
            workers: [{ id: 'h:1:a', age_s: 3, item_id: null, processed: 0, failed: 0, stopping: false, uptime_s: 40,
                state: 'schema_mismatch', detail: 'схема БД отстаёт от кода: в БД d9e4f5a6b7c8, код ожидает a3c4d5e6f7b8' }],
        });
        await act(async () => { root.render(<WorkerQueueSection />); });
        await flush();
        expect(container.textContent).toContain('Воркер на связи, но не обрабатывает очередь');
        expect(container.textContent).not.toContain('Воркер не запущен');
        expect(container.textContent).toContain('Готовы обрабатывать: 0 из 1');
        expect(container.textContent).toContain('схема БД несовместима');
        expect(container.querySelector('[data-testid="worker-detail"]')?.textContent).toContain('код ожидает a3c4d5e6f7b8');
    });

    it('сигнал старой версии без состояния — не считается готовым', async () => {
        apiMock.platformAdmin.queue.mockResolvedValue({
            ...base, attention: true, workers_ready: 0,
            workers: [{ id: 'h:1:a', age_s: 3, item_id: null, processed: 0, failed: 0, stopping: false, uptime_s: 40,
                state: 'unknown', detail: null }],
        });
        await act(async () => { root.render(<WorkerQueueSection />); });
        await flush();
        expect(container.textContent).toContain('Воркер на связи, но не обрабатывает очередь');
        expect(container.textContent).toContain('Готовы обрабатывать: 0 из 1');
        expect(container.textContent).toContain('старая версия — перезапустите');
    });

    it('отмена задания в работе — с подтверждением; повтор упавшего', async () => {
        apiMock.platformAdmin.queue.mockResolvedValue({
            ...base, attention: false, workers_ready: 1,
            workers: [{ id: 'h:1:a', age_s: 4, item_id: 5, processed: 2, failed: 1, stopping: false, uptime_s: 90, state: 'ready', detail: null }],
            counts: { pending: 0, processing: 1, ready: 2, failed: 1, cancelled: 0 },
            running: [item({})],
            failed: [item({ id: 6, status: 'failed_generation', failure_reason: 'Сеть недоступна', finished_at: '2026-12-19T10:01:00' })],
        });
        apiMock.platformAdmin.cancelItem.mockResolvedValue({ cancelled: 0, cancel_requested: 1, quota_refunded: 0 });
        apiMock.platformAdmin.retryItem.mockResolvedValue({});
        const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
        await act(async () => { root.render(<WorkerQueueSection />); });
        await flush();
        expect(container.textContent).toContain('Воркеров на связи: 1');
        expect(container.textContent).toContain('задание #5');
        await act(async () => { btn('Отменить')!.click(); });
        expect(apiMock.platformAdmin.cancelItem).not.toHaveBeenCalled(); // отказ в подтверждении
        await act(async () => { btn('Отменить')!.click(); });
        await flush();
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(apiMock.platformAdmin.cancelItem).toHaveBeenCalledWith(2, 5);
        expect(container.textContent).toContain('запрошена остановка');
        await act(async () => { btn('Повторить')!.click(); });
        await flush();
        expect(apiMock.platformAdmin.retryItem).toHaveBeenCalledWith(2, 6);
    });
});
