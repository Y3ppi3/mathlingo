import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LimitExplorer from './LimitExplorer';
import SeriesExplorer from './SeriesExplorer';
import TransferCheck from './TransferCheck';
import { TRANSFER_TASKS } from '../../games/transferTasks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

const q = (testid: string) => container.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
const click = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());
const times = (n: number, testid: string) => { for (let i = 0; i < n; i++) click(q(testid)); };
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith(label));
const props = { doneLabel: 'Дальше', skipLabel: 'Пропустить', onDone: () => {} };

describe('исследование предела', () => {
    it('вывод — только после трёх шагов с каждой стороны; устранимый разрыв и скачок различаются', () => {
        act(() => root.render(<LimitExplorer {...props} />));
        expect(q('value-left')?.textContent).toBe('слева: —');
        times(3, 'approach-left');
        expect(q('value-left')?.textContent).toContain('x = 0,75');
        expect(q('limit-conclusion-removable')).toBeNull();
        times(3, 'approach-right');
        expect(q('value-right')?.textContent).toContain('значение 2,25');
        expect(q('limit-conclusion-removable')?.textContent).toContain('устранимый');
        expect(q('explorer-done')?.textContent).toBe('Пропустить');
        // Сравнивать пока не с чем: вторую функцию ещё не открывали.
        expect(q('limit-comparison')).toBeNull();

        click(button('Функция B'));
        expect(q('value-left')?.textContent).toBe('слева: —');
        times(3, 'approach-left');
        times(3, 'approach-right');
        expect(q('limit-conclusion-jump')?.textContent).toContain('скачок');
        const rows = [...q('limit-comparison')!.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent));
        expect(rows).toEqual([
            ['Слева', '2', '1'], ['Справа', '2', '3'], ['Предел в точке', '2', 'нет'],
            ['Значение при x = 1', 'не определено', '3'], ['Разрыв', 'устранимый', 'скачок'],
        ]);
        expect(q('explorer-done')?.textContent).toBe('Дальше');
    });

    it('уйти можно в любой момент', () => {
        const onDone = vi.fn();
        act(() => root.render(<LimitExplorer {...props} onDone={onDone} />));
        click(q('explorer-done'));
        expect(onDone).toHaveBeenCalled();
    });
});

describe('исследование рядов', () => {
    it('члены открываются по одному, суммы расходятся, вывод с обоснованием — после пяти', () => {
        act(() => root.render(<SeriesExplorer {...props} />));
        expect([q('sum-A')?.textContent, q('sum-B')?.textContent]).toEqual(['0', '0']);
        click(q('add-1'));
        expect(q('series-count')?.textContent).toBe('1');
        expect([q('sum-A')?.textContent, q('sum-B')?.textContent]).toEqual(['0,5', '0,1667']);
        times(3, 'add-1');
        expect(q('series-conclusion')).toBeNull();
        // Пачками открыть нельзя, пока не открыты первые пять по одному.
        click(q('add-100'));
        expect(q('series-count')?.textContent).toBe('4');
        click(q('add-1'));
        click(q('add-100'));
        expect(q('series-conclusion')?.textContent).toContain('A расходится');
        // Сумма B не выше 1/2, сумма A уже далеко за ней.
        expect(Number(q('sum-B')!.textContent!.replace(',', '.'))).toBeLessThan(0.5);
        expect(Number(q('sum-A')!.textContent!.replace(',', '.'))).toBeGreaterThan(4);
    });

    it('шкала постоянная: с каждым членом ни один столбик не укорачивается; таблица — последние суммы', () => {
        act(() => root.render(<SeriesExplorer {...props} />));
        const widths = () => ['A', 'B'].map((id) => Number.parseFloat((q(`series-${id}`)!.querySelector('[style]') as HTMLElement).style.width));
        let previous = widths();
        for (const testid of [...Array<string>(8).fill('add-1'), ...Array<string>(10).fill('add-100')]) {
            click(q(testid));
            widths().forEach((width, i) => {
                expect(width).toBeGreaterThan(previous[i]);
                expect(width).toBeLessThan(100);
            });
            previous = widths();
        }
        expect(q('series-count')?.textContent).toBe('1000');
        expect([...q('series-table')!.querySelectorAll('tbody tr td:first-child')].map((c) => c.textContent)).toEqual(['997', '998', '999', '1000']);
    });
});

describe('задача на новом примере', () => {
    const task = TRANSFER_TASKS['series-filling'];
    const radios = () => [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')];

    it('одна попытка: после проверки ответ не меняется и подсказки нет до неё', () => {
        act(() => root.render(<TransferCheck task={task} onClose={() => {}} />));
        expect(container.textContent).not.toContain(task.reason);
        expect(button('Проверить')?.hasAttribute('disabled')).toBe(true);
        click(radios()[0]);
        click(button('Проверить'));
        expect(q('transfer-verdict')?.dataset.correct).toBe('false');
        expect(container.querySelector('fieldset')?.disabled).toBe(true);
        expect(button('Проверить')).toBeUndefined();
        expect(container.textContent).toContain('не записывается в прогресс');
    });

    it('верный ответ отмечается как самостоятельный', () => {
        act(() => root.render(<TransferCheck task={task} onClose={() => {}} />));
        click(radios()[task.correct]);
        click(button('Проверить'));
        expect(q('transfer-verdict')?.dataset.correct).toBe('true');
    });
});
