// «Остановить» в Playground просит сервер остановить прогон (а не только рвёт
// ожидание в браузере) и честно показывает, что успело выполниться.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeLocale } from '../../../i18n/config';
import type { PlaygroundRun } from '../../../api/aiAdminApi';

const api = vi.hoisted(() => ({ run: vi.fn(), cancel: vi.fn(), estimate: vi.fn() }));
vi.mock('../../../api/aiAdminApi', () => ({
    aiAdmin: { models: () => Promise.resolve([{ id: 1, display_name: 'Модель A', model_id: 'a', status: 'active', provider: 'openai' }]) },
    aiPlayground: {
        suites: () => Promise.resolve([{ id: 'math', items: [] }]),
        estimate: api.estimate, run: api.run, cancel: api.cancel, rate: vi.fn(),
    },
}));
import AiTesting from './AiTesting';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
    await changeLocale('ru');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks(); });

const click = (label: string) => {
    const b = [...container.querySelectorAll('button')].find((x) => x.textContent?.trim() === label);
    if (!b) throw new Error(`нет кнопки «${label}»`);
    b.click();
};
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('Playground: остановка прогона', () => {
    it('передаёт ключ прогона, «Остановить» вызывает отмену на сервере и показывает итог', async () => {
        let finish: (r: PlaygroundRun) => void = () => {};
        api.estimate.mockResolvedValue({ models: [], requests: 3, total_known: '0', unknown_price: [], needs_confirmation: false });
        api.run.mockImplementation(() => new Promise<PlaygroundRun>((res) => { finish = res; }));
        api.cancel.mockResolvedValue({ cancel_requested: true });
        await act(async () => { root.render(<AiTesting />); });
        await flush();
        await act(async () => { (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click(); });
        await act(async () => { click('Запустить'); });
        await flush();
        await act(async () => { [...container.querySelectorAll('[role="dialog"] button')].at(-1)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        await flush();
        const body = api.run.mock.calls[0][0];
        expect(body.run_token).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
        await act(async () => { click('Остановить'); });
        expect(api.cancel).toHaveBeenCalledWith(body.run_token);
        expect(container.textContent).toContain('Остановка запрошена');
        await act(async () => {
            finish({ id: 5, cancelled: true, skipped: 2, summary: [], cells: [
                { model_id: 1, model: 'Модель A', provider: 'openai', item: 'arith-1', is_test: false, ok: true, text: 'ОТВЕТ: 386', after_cancel: true },
                { model_id: 1, model: 'Модель A', provider: 'openai', item: 'frac-1', is_test: false, ok: false, error: 'cancelled', skipped: true },
            ] });
        });
        await flush();
        expect(container.textContent).toContain('Прогон остановлен. Не выполнено запросов: 2');
        expect(container.textContent).toContain('пришло после остановки');
        expect(container.textContent).toContain('не выполнялось');
    });
});
