// Компонент помощника в jsdom: прогрессия уровней, сброс при смене задания и
// аккаунта, устаревшие ответы, смена языка, ошибки, проактивное предложение
// и отсутствие ответа в отрисованном тексте на всех языках.
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => ({ requestExamHint: vi.fn() }));
vi.mock('../../api/studentApi', () => apiMock);

import ChubzikAssistant, { type ChubzikAssistantHandle } from './ChubzikAssistant';
import { changeLocale } from '../../i18n/config';
import { SUPPORTED_LOCALES } from '../../i18n/locales';
import { ASSISTANT_PREFS_KEY } from './prefs';
import type { ExamHint } from '../../api/studentApi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Ответ сервера для «Найдите значение выражения 12 + 7 · 3» (ответ 33) —
// те же ключи и числа, что отдаёт exam_hints.build_hint.
const ARITH: Record<number, Pick<ExamHint, 'key' | 'params' | 'animation'>> = {
    1: { key: 'arithmetic.l1_generic', params: {}, animation: 'thinking' },
    2: { key: 'arithmetic.l2', params: { b: 7, c: 3 }, animation: 'pointing' },
    3: { key: 'arithmetic.l3', params: { a: 12, b: 7, c: 3 }, animation: 'pointing' },
    4: { key: 'arithmetic.l4_example', params: { ea: 5, eb: 4, ec: 6, eprod: 24, eresult: 29 }, animation: 'encouraging' },
};
const ANSWER = '33';

function serverHint(taskId: number, level: number): ExamHint {
    return { task_id: taskId, level, max_level: 4, category: 'arithmetic', has_more: level < 4, ...ARITH[level] };
}

let container: HTMLDivElement;
let root: Root;
const ref = createRef<ChubzikAssistantHandle>();

async function flush() {
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
}
async function render(taskId: number, userId: number | null = 1) {
    await act(async () => { root.render(<ChubzikAssistant ref={ref} taskId={taskId} userId={userId} />); });
    await flush();
}
const q = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const hints = () => [...container.querySelectorAll('[data-testid="assistant-hint"]')].map((e) => e.textContent ?? '');
async function click(id: string) {
    await act(async () => { q(id)!.click(); });
    await flush();
}

beforeEach(async () => {
    localStorage.clear();
    apiMock.requestExamHint.mockReset();
    apiMock.requestExamHint.mockImplementation(async (taskId: number, level: number) => serverHint(taskId, level));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await changeLocale('ru');
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

describe('ChubzikAssistant', () => {
    it('открывает подсказки по уровням 1 → 4 и не предлагает пятую', async () => {
        await render(11);
        expect(q('assistant-message')!.textContent).toMatch(/Подсказка/);
        for (const level of [1, 2, 3, 4]) {
            await click('assistant-ask');
            expect(apiMock.requestExamHint).toHaveBeenLastCalledWith(11, level);
        }
        expect(hints()).toHaveLength(4);
        expect(q('assistant-ask')).toBeNull();
        expect(q('assistant-no-more')).not.toBeNull();
        expect(ref.current!.hintsUsed()).toBe(4);
    });

    it('подставляет числа из условия', async () => {
        await render(11);
        await click('assistant-ask');
        await click('assistant-ask');
        expect(hints()[1]).toContain('7 · 3');
    });

    it('смена задания и смена аккаунта начинают попытку заново', async () => {
        await render(11);
        await click('assistant-ask');
        expect(hints()).toHaveLength(1);
        await render(12);
        expect(hints()).toHaveLength(0);
        expect(ref.current!.hintsUsed()).toBe(0);
        await click('assistant-ask');
        await render(12, 2);
        expect(hints()).toHaveLength(0);
        await click('assistant-ask');
        expect(apiMock.requestExamHint).toHaveBeenLastCalledWith(12, 1);
    });

    it('ответ для уже сменившегося задания не показывается', async () => {
        let release!: () => void;
        apiMock.requestExamHint.mockImplementationOnce((taskId: number, level: number) =>
            new Promise((resolve) => { release = () => resolve(serverHint(taskId, level)); }));
        await render(11);
        await act(async () => { q('assistant-ask')!.click(); });
        await render(12);
        await act(async () => { release(); });
        await flush();
        expect(hints()).toHaveLength(0);
    });

    it('смена языка переводит открытые подсказки, не сбрасывая их', async () => {
        await render(11);
        await click('assistant-ask');
        await click('assistant-ask');
        const ru = hints();
        await act(async () => { await changeLocale('en'); });
        await flush();
        const en = hints();
        expect(en).toHaveLength(2);
        expect(en[1]).not.toBe(ru[1]);
        expect(en[1]).toContain('7 · 3');
        expect(apiMock.requestExamHint).toHaveBeenCalledTimes(2);
    });

    it('429 — понятное сообщение, подсказка остаётся доступной', async () => {
        apiMock.requestExamHint.mockRejectedValueOnce(Object.assign(new Error('429'), { response: { status: 429 } }));
        await render(11);
        await click('assistant-ask');
        expect(q('assistant-message')!.textContent).toMatch(/подсказок подряд/);
        await click('assistant-ask');
        expect(hints()).toHaveLength(1);
    });

    it('после двух неверных ответов предлагает подсказку; «да» открывает её', async () => {
        await render(11);
        await act(async () => { ref.current!.reportAnswer(false); });
        expect(q('assistant-offer-yes')).toBeNull();
        await act(async () => { ref.current!.reportAnswer(false); });
        expect(q('assistant-offer-yes')).not.toBeNull();
        await click('assistant-offer-yes');
        expect(hints()).toHaveLength(1);
    });

    it('проактивные предложения отключаются, настройка сохраняется', async () => {
        await render(11);
        await act(async () => { q('assistant-proactive')!.click(); });
        expect(JSON.parse(localStorage.getItem(ASSISTANT_PREFS_KEY)!).proactive).toBe(false);
        await act(async () => { ref.current!.reportAnswer(false); ref.current!.reportAnswer(false); });
        expect(q('assistant-offer-yes')).toBeNull();
        expect(q('assistant-ask')).not.toBeNull();
    });

    it('сворачивается и разворачивается, состояние подсказок не теряется', async () => {
        await render(11);
        await click('assistant-ask');
        await click('assistant-minimize');
        expect(q('assistant')).toBeNull();
        expect(JSON.parse(localStorage.getItem(ASSISTANT_PREFS_KEY)!).minimized).toBe(true);
        await click('assistant-expand');
        expect(hints()).toHaveLength(1);
    });

    it('верный ответ после подсказок — похвала, без штрафа и без новых запросов', async () => {
        await render(11);
        await click('assistant-ask');
        await act(async () => { ref.current!.reportAnswer(true); });
        expect(q('assistant-message')!.textContent).toMatch(/подсказки помогли/i);
        expect(q('assistant-ask')).toBeNull();
        expect(ref.current!.hintsUsed()).toBe(1);
    });

    it.each(SUPPORTED_LOCALES)('%s: все уровни без ответа и без неподставленных {{…}}', async (locale) => {
        await changeLocale(locale);
        await render(11);
        for (let i = 0; i < 4; i++) await click('assistant-ask');
        const text = container.textContent ?? '';
        expect(hints()).toHaveLength(4);
        expect(text).not.toMatch(/{{|}}/);
        for (const h of hints()) expect(h.split(/[^0-9]+/)).not.toContain(ANSWER);
    });
});
