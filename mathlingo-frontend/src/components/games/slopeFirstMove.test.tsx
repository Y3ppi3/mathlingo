import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SlopeField from './SlopeField';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TASK = {
    id: 'sf2', question: 'Какая кривая — решение?', fieldExpression: '2*x', startPoint: [0, 1] as [number, number],
    correctAnswer: 'x^2 + 1', options: ['x^2 + 1', '2*x + 1', 'x^2/2 + 1', 'exp(2*x)'], difficulty: 1, hints: [],
};

let container: HTMLDivElement;
let root: Root;
const onComplete = vi.fn();
beforeEach(() => {
    localStorage.clear();
    onComplete.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<SlopeField tasksSource={[TASK]} difficulty={1} onComplete={onComplete} />));
    act(() => button('Начать').click());
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
const q = (testid: string) => container.querySelector(`[data-testid="${testid}"]`);
const slope = (value: number) => container.querySelector<HTMLButtonElement>(`[data-slope="${value}"]`)!;
const curves = () => container.querySelectorAll('[data-testid="slope-curve"]').length;
const text = () => container.textContent ?? '';

describe('«Наклон»: первый ход', () => {
    it('что сделать — видно сразу, без правил; кривых-ответов ещё нет', () => {
        expect(text()).toContain('Шаг 1 из 2: какой наклон в точке (0; 1)?');
        expect(text()).toContain('Подставьте x = 0, y = 1 в правую часть и выберите наклон отрезка.');
        expect([...container.querySelectorAll('[data-slope]')].map((b) => b.textContent)).toEqual(['0', '1', '2']);
        expect(curves()).toBe(0);
        expect(container.querySelector('[data-option]')).toBeNull();
    });

    it('ошибка показывает, куда увёл бы отрезок, не двигает точку и не раскрывает ответ', () => {
        act(() => slope(2).click());
        expect(q('slope-feedback')!.textContent).toContain('С наклоном 2 отрезок ушёл бы в точку (0,5; 2)');
        expect(q('slope-feedback')!.textContent).not.toContain('Верно');
        expect(q('slope-ghost')).not.toBeNull();
        expect(q('slope-path')).toBeNull();
        expect(slope(2).disabled).toBe(true);
        expect(text()).toContain('Шаг 1 из 2');
    });

    it('верный наклон сразу кладёт отрезок и объясняет новую точку', () => {
        act(() => slope(0).click());
        expect(q('slope-feedback')!.textContent).toContain('в точке (0; 1) наклон 0. За 0,5 вправо высота меняется на 0 — новая точка (0,5; 1).');
        expect(q('slope-path')).not.toBeNull();
        expect(q('slope-ghost')).toBeNull();
        expect(text()).toContain('Шаг 2 из 2: какой наклон в точке (0,5; 1)?');
    });

    it('неверная кривая у конца верного пути: игра показывает, где не сходится наклон, и не раскрывает ответ', () => {
        act(() => slope(0).click());
        act(() => slope(1).click());
        act(() => container.querySelector<HTMLElement>('[data-option="x^2/2 + 1"]')!.closest('button')!.click());
        expect(q('slope-feedback')!.textContent).toBe('У этой кривой в точке (1; 1,5) наклон 1, а уравнение требует 2.');
        expect(q('slope-miss')).not.toBeNull();
        expect(q('slope-exact')).toBeNull();
    });

    it('после двух шагов появляются кривые; очки — только за выбор кривой, как раньше', () => {
        act(() => slope(2).click());
        act(() => slope(0).click());
        act(() => slope(1).click());
        expect(q('slope-step')).toBeNull();
        expect(text()).toContain('Путь — только приближение');
        expect(curves()).toBe(4);
        act(() => container.querySelector<HTMLElement>('[data-option="x^2 + 1"]')!.closest('button')!.click());
        expect(q('slope-exact')!.textContent).toContain('только приближение');
        expect([...container.querySelectorAll('[data-option]')].map((o) => o.getAttribute('data-option'))).toEqual(['x^2 + 1']);
        act(() => button('Завершить').click());
        // Ошибка в шаге очки не отнимает и не добавляет.
        expect(onComplete).toHaveBeenCalledWith(10, 10);
    });
});
