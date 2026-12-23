// Правила посреди раунда в играх GamePage: пока окно «?» открыто, раунд стоит —
// часы, раскрытие членов ряда и «приближение» графика не двигаются, а после
// «Понятно, продолжаем» идут дальше с того же места.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import IntegralBuilder from './IntegralBuilder';
import LimitsApproach from './LimitsApproach';
import SeriesFilling from './SeriesFilling';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const text = () => container.textContent ?? '';
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const button = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const openRules = () => act(() => document.querySelector<HTMLButtonElement>('button[aria-label="Как играть"]')!.click());
const closeRules = () => act(() => button('Понятно, продолжаем')!.click());
const rulesOpen = () => !!document.querySelector('[data-rules-root]');

beforeEach(() => {
    vi.useFakeTimers();
    // recharts (ResponsiveContainer) ждёт ResizeObserver, которого нет в jsdom.
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('«Сборка интегралов»: правила посреди раунда', () => {
    const X2 = { id: 'i1', question: '∫ x² dx', solutionPieces: ['x³/3', '+C'], distractors: ['x²/2', '3x²'], difficulty: 'easy' as const };
    const clock = () => text().match(/(\d+:\d\d)/)?.[1];

    it('часы стоят, пока правила открыты, и идут после закрытия', () => {
        act(() => root.render(<IntegralBuilder problemsSource={[X2]} initialDifficulty={1} timeLimit={300} />));
        act(() => button('Начать игру')!.click());
        advance(3000);
        expect(clock()).toBe('04:57');
        openRules();
        expect(rulesOpen()).toBe(true);
        advance(60_000);
        expect(clock()).toBe('04:57');
        closeRules();
        expect(rulesOpen()).toBe(false);
        advance(2000);
        expect(clock()).toBe('04:55');
    });

    it('после верного ответа следующая задача ждёт закрытия правил', () => {
        act(() => root.render(<IntegralBuilder problemsSource={[X2]} initialDifficulty={1} timeLimit={300} />));
        act(() => button('Начать игру')!.click());
        for (const p of ['x³/3', '+C']) {
            act(() => document.querySelector<HTMLButtonElement>(`button[aria-label="Добавить «${p}» в решение"]`)!.click());
        }
        act(() => button('Проверить')!.click());
        expect(text()).toContain('Правильно!');
        openRules();
        advance(5000);
        expect(text()).toContain('Правильно!');             // сборка и отзыв на месте
        closeRules();
        expect(text()).not.toContain('Правильно!');         // новая задача — после закрытия
    });
});

describe('«Приближение»: правила посреди раунда', () => {
    const TASK = { id: 'l1', question: 'Чему равен предел?', functionExpression: 'x^2', approachX: '2', correctAnswer: '4', options: ['4', '2', '0', '∞'], difficulty: 3, hints: [] };

    it('пока правила открыты, график не «приближается»; после закрытия — доходит', () => {
        act(() => root.render(<LimitsApproach tasksSource={[TASK]} difficulty={3} onComplete={() => {}} />));
        act(() => button('Начать')!.click());
        // Перед раундами — исследование; пропускаем, как сделал бы ученик.
        act(() => button('Пропустить и перейти к раундам')!.click());
        advance(300);
        expect(text()).toContain('Приближаемся…');
        openRules();
        advance(10_000);
        expect(text()).toContain('Приближаемся…');
        closeRules();
        advance(2000);
        expect(text()).toContain('Куда стремится график?');
    });
});

describe('«Наполнение»: правила посреди раунда', () => {
    const TASK = { id: 's1', question: 'Сходится ли ряд?', termExpression: '1/n^2', correctAnswer: 'Сходится', options: ['Сходится', 'Расходится'], difficulty: 3, hints: [] };
    const shown = () => Number(text().match(/S(\d+) =/)?.[1]);

    it('пока правила открыты, новые члены ряда не раскрываются; после закрытия — с того же места', () => {
        act(() => root.render(<SeriesFilling tasksSource={[TASK]} difficulty={3} onComplete={() => {}} />));
        act(() => button('Начать')!.click());
        // Перед раундами — исследование; пропускаем, как сделал бы ученик.
        act(() => button('Пропустить и перейти к раундам')!.click());
        advance(450 * 2);
        expect(shown()).toBe(2);
        openRules();
        advance(10_000);
        expect(shown()).toBe(2);
        closeRules();
        advance(450);
        expect(shown()).toBe(3);
    });
});
