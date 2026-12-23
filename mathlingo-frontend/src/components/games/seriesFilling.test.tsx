import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SeriesFilling from './SeriesFilling';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TASK = { id: 's1', question: 'Сходится ли ряд?', termExpression: '1/(n*(n+1))', correctAnswer: 'Сходится', options: ['Сходится', 'Расходится'], difficulty: 3, hints: [] };

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

const click = (label: string) => act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === label)!.click());

describe('«Наполнение»: первый член', () => {
    it('до раскрытия — S0 = 0, после — фактическая сумма S1', () => {
        act(() => root.render(<SeriesFilling tasksSource={[TASK]} difficulty={3} onComplete={() => {}} />));
        click('Начать');
        click('Пропустить и перейти к раундам');
        expect(container.textContent).toContain('S0 = 0');
        expect(container.textContent).not.toContain('S1 =');
        act(() => { vi.advanceTimersByTime(450); });
        expect(container.textContent).toContain('S1 = 0.500');
    });
});

describe('«Наполнение»: что вводная обещает про сосуд', () => {
    // Окно «Как играть» рендерится порталом в body.
    const text = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');
    const checkRules = () => {
        expect(text()).toContain('Уровень в сосуде — текущая частичная сумма');
        expect(text()).toContain('край, зависит от выбранной шкалы');
        expect(text()).toContain('По конечному числу членов нельзя сделать вывод, сходится ли ряд');
        expect(text()).not.toMatch(/до края|через край|ниже края|замедляется/);
    };

    it('на стартовом экране и в окне «Как играть» посреди раунда текст один и тот же', () => {
        act(() => root.render(<SeriesFilling tasksSource={[TASK]} difficulty={3} onComplete={() => {}} />));
        checkRules();
        click('Начать');
        click('Пропустить и перейти к раундам');
        act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Как играть"]')!.click());
        checkRules();
    });
});

describe('«Наполнение»: сосуд в раунде не выдаёт ответ', () => {
    const vessel = () => container.querySelector('[data-testid="series-vessel"]')!;
    const height = () => container.querySelector<HTMLElement>('[data-testid="series-level"]')!.style.height;
    const tick = () => act(() => { vi.advanceTimersByTime(450); });

    /** Вид сосуда до ответа после каждого члена: 0, 1, …, 8. */
    function reveal(termExpression: string, correctAnswer: string): string[] {
        act(() => root.render(
            <SeriesFilling key={termExpression + correctAnswer} tasksSource={[{ ...TASK, termExpression, correctAnswer, options: ['1', 'расходится'] }]} difficulty={3} onComplete={() => {}} />,
        ));
        click('Начать');
        click('Пропустить и перейти к раундам');
        const frames = [vessel().outerHTML];
        for (let n = 1; n <= 8; n++) { tick(); frames.push(vessel().outerHTML); }
        return frames;
    }

    it('при равных частичных суммах сходящийся и расходящийся ряды выглядят одинаково', () => {
        const convergent = reveal('1/2^n', '1');
        // Первые восемь членов те же, дальше все равны 1: ряд расходится.
        const divergent = reveal('n <= 8 ? 1/2^n : 1', 'расходится');
        expect(divergent).toEqual(convergent);
        expect(convergent[8]).toContain('S8 = 0.996');
    });

    it('шкала не подстраивается под ответ', () => {
        expect(reveal('1/2^n', '1')).toEqual(reveal('1/2^n', '100'));
        expect(height()).toBe(`${(0.99609375 / 7) * 100}%`);
    });

    it.each([['n', 'S8 = 36.000', '100%'], ['-1', 'S8 = -8.000', '0%']])(
        'сумма вне шкалы (a(n) = %s): число видно, пометка «Вне шкалы», без «переливается»',
        (term, sum, level) => {
            reveal(term, 'расходится');
            expect(vessel().textContent).toContain(sum);
            expect(vessel().textContent).toContain('Вне шкалы');
            expect(container.textContent).not.toContain('переливается');
            expect(height()).toBe(level);
        },
    );

    it('сумма внутри шкалы — без пометки', () => {
        reveal('1/n', 'расходится');
        expect(vessel().textContent).not.toContain('Вне шкалы');
    });
});
