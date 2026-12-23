import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changeLocale } from '../../../i18n/config';
import type { LimitsStatusData } from '../../../api/aiAdminApi';
import LimitsStatus from './LimitsStatus';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reset = new Date(Date.now() + 3 * 3600_000).toISOString();
const bar = (key: string, used: number | string, limit: number | string | null, extra = {}) =>
    ({ key, period: 'day' as const, unit: 'requests' as const, used, reserved: 0, limit, currency: null, reset_at: reset, ...extra });
const DATA: LimitsStatusData = {
    timezone: 'UTC', now: new Date().toISOString(), resets: { day: reset, month: reset }, currency: 'USD',
    bars: [
        bar('global_daily_requests', 1950, 2000), bar('global_monthly_requests', 100, 40000),
        { ...bar('global_daily_cost', '0', null), unit: 'cost', currency: 'USD' },
        bar('per_admin_daily_requests', 0, 0), bar('per_purpose_daily_requests', 80, 100, { purpose: 'hint' }),
    ],
    students: { limit: 30, reset_at: reset, active: 3, max_used: 30, at_limit: 1, near_limit: 1 },
    tokens: { day: { input: null, output: null, ok_without_usage: 0, ok_missing_pricing: 2 }, month: { input: 10, output: 5, ok_without_usage: 0, ok_missing_pricing: 2 }, limit: null },
    concurrency: { per_process_limit: 4, in_flight_all_processes: 1 },
    unsupported: ['weekly_requests'], external: { provider_limits: 'unavailable' },
};

let container: HTMLDivElement; let root: Root;
beforeEach(async () => { await changeLocale('ru'); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('Лимиты сейчас', () => {
    it('состояния подписаны текстом, а не только цветом; «без лимита» ≠ «запрещено»', async () => {
        await act(async () => { root.render(<LimitsStatus data={DATA} />); });
        const st = (id: string) => container.querySelector(`[data-testid="${id}"]`)!;
        expect(st('meter-global_daily_requests').getAttribute('data-state')).toBe('critical');
        expect(st('meter-global_daily_requests').textContent).toContain('Почти исчерпан');
        expect(st('meter-global_daily_requests').textContent).toMatch(/осталось 50/);
        expect(st('meter-global_daily_cost').textContent).toContain('Без лимита');
        expect(st('meter-per_admin_daily_requests').textContent).toContain('Запрещено (лимит 0)');
        expect(st('meter-per_purpose_daily_requests-hint').textContent).toContain('Подсказки Чубзика');
        expect(st('meter-per_purpose_daily_requests-hint').getAttribute('data-state')).toBe('warning');
        const text = container.textContent!;
        expect(text).toContain('не квоты подписок ChatGPT');
        expect(text).toContain('UTC');
        expect(text).toContain('нет данных');                // токены за сутки — не «0»
        expect(text).toContain('успешных запросов без цены: 2');
        expect(text).toContain('достигли лимита: 1');
    });
});
