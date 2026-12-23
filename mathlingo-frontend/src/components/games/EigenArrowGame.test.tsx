// «Стрелка Судьбы». Подпись под полем раньше говорила «Тик 0 … (за шаг 18,4°)»
// сразу после запуска — угол был посчитан для СЛЕДУЮЩЕГО умножения, а счётчик
// читался как номер текущего. Теперь: «Выполнено шагов: N. Следующий шаг
// повернёт стрелку на X°». Перед первым уровнем — пробное умножение на
// отдельном экране: (1, 1) → (2, 1), без тиков, звёзд и прогресса.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EigenArrowGame from './EigenArrowGame';
import { EIGEN_ARROW_LEVELS, getLevelById } from '../../games/eigenArrow/levels';
import { resetEigenArrowSessionForTests } from '../../games/eigenArrow/session';
import { TRIAL_EXPLANATION, forecastText, productText, slopeAngle, trialChain } from '../../games/eigenArrow/trial';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const btn = (text: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };

function render(id: string) {
    const handlers = { onTick: vi.fn(), onComplete: vi.fn() };
    act(() => root.render(<EigenArrowGame level={getLevelById(id)!} {...handlers} />));
    const intro = btn('Понятно, к пробному умножению') ?? btn('Понятно, поехали');
    if (intro) click(intro);
    return handlers;
}

beforeEach(() => {
    resetEigenArrowSessionForTests();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('пробное умножение: математика', () => {
    it('(1, 1) → (2, 1): горизонталь удвоилась, вертикаль сохранилась', () => {
        expect(trialChain(1)[1]).toEqual([2, 1]);
        expect(productText([1, 1])).toBe('(2·1 + 0·1, 0·1 + 1·1) = (2, 1)');
        expect(TRIAL_EXPLANATION).toMatch(/Горизонтальная координата удвоилась.*вертикальная сохранилась/);
        expect(trialChain(3).map(slopeAngle)).toEqual([45, 26.6, 14, 7.1]);
        expect(forecastText()).toContain('(4, 1), (8, 1), (16, 1)');
    });

    it('совпадает с первым уровнем — пример стоит перед ним', () => {
        expect(EIGEN_ARROW_LEVELS[0].matrix).toEqual([[2, 0], [0, 1]]);
        expect(EIGEN_ARROW_LEVELS[0].start).toEqual([1, 1]);
    });
});

describe('пробное умножение в игре', () => {
    it('до умножения одна стрелка, после — обе и объяснение; затем обычный раунд с нулём тиков', () => {
        const h = render('ea-1');
        expect(q('eigen-trial')).toBeTruthy();
        expect(q('eigen-trial-before')).toBeTruthy();
        expect(q('eigen-trial-after')).toBeNull();
        click(q('eigen-trial-multiply'));
        expect(q('eigen-trial-before')).toBeTruthy();
        expect(q('eigen-trial-after')?.textContent).toBe('(2, 1)');
        expect(q('eigen-trial-feedback')?.textContent).toContain('= (2, 1)');
        expect(q('eigen-trial-feedback')?.textContent).toContain('стрелка ложится на горизонтальную ось');
        click(q('eigen-trial-continue'));
        expect(q('eigen-trial')).toBeNull();
        expect(q('eigen-ticks')?.textContent).toBe('0');
        expect(h.onTick).not.toHaveBeenCalled();
        expect(h.onComplete).not.toHaveBeenCalled();
    });

    it('пропуск и повтор через «Как играть»', () => {
        const h = render('ea-1');
        click(q('eigen-trial-skip'));
        expect(q('eigen-trial')).toBeNull();
        click(container.querySelector('button[aria-label="Как играть"]'));
        click(q('eigen-trial-replay'));
        expect(q('eigen-trial')).toBeTruthy();
        click(q('eigen-trial-multiply'));
        click(q('eigen-trial-continue'));
        expect(h.onTick).not.toHaveBeenCalled();
    });

    it('на других уровнях примера нет', () => {
        render('ea-2');
        expect(q('eigen-trial')).toBeNull();
        click(container.querySelector('button[aria-label="Как играть"]'));
        expect(q('eigen-trial-replay')).toBeNull();
    });
});

describe('подпись: следующий поворот и число выполненных шагов', () => {
    it('до и после первого тика', () => {
        const h = render('ea-1');
        click(q('eigen-trial-skip'));
        click(btn('Запустить судьбу'));
        expect(q('eigen-ticks')?.textContent).toBe('0');
        expect(q('eigen-hint')?.textContent).toBe('Выполнено шагов: 0. Следующий шаг повернёт стрелку на 18.4°.');
        expect(q('eigen-hint')?.textContent).not.toMatch(/Тик 0/);

        click(btn('Тик'));
        expect(h.onTick).toHaveBeenCalledTimes(1);
        expect(q('eigen-ticks')?.textContent).toBe('1');
        expect(q('eigen-hint')?.textContent).toBe('Выполнено шагов: 1. Следующий шаг повернёт стрелку на 12.5°.');
    });
});
