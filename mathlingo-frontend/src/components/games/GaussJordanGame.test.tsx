// «Побег Гаусса-Жордана», первый уровень. Строки недоступны, пока не выбрана
// операция, — поэтому подсказка ведёт по порядку «Умножить → R1 → 1/2», а
// изменяемая строка подсвечивается целиком, по обе стороны черты. После хода
// подсвечивается следующий ненулевой элемент слева: 1/2 над второй единицей.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GaussJordanGame from './GaussJordanGame';
import { GAUSS_JORDAN_LEVELS } from '../../games/gaussJordan/levels';
import { GAME_GUIDE } from '../../games/guide';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const btn = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };
const rowText = (i: number) => [...q(`gj-row-${i}`)!.querySelectorAll('[data-cell]')].map((c) => c.textContent).join(' ');

function render(levelIndex: number) {
    const onMove = vi.fn();
    act(() => root.render(<GaussJordanGame level={GAUSS_JORDAN_LEVELS[levelIndex]} onMove={onMove} />));
    const go = btn('Понятно, поехали');
    if (go) click(go);
    return onMove;
}

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('«Разминка 2×2»: порядок первого хода', () => {
    it('Умножить → R1 → 1/2, вся строка подсвечена, затем цель — 1/2 над второй единицей', () => {
        const onMove = render(0);
        expect(GAUSS_JORDAN_LEVELS[0].title).toBe('Разминка 2×2');

        expect(q('gj-coach')?.textContent).toContain('«Умножить»');
        expect(btn('R1')).toHaveProperty('disabled', true);               // строки ждут операцию
        expect(btn('Умножить')?.dataset.coach).toBe('true');

        click(btn('Умножить'));
        expect(btn('R1')).toHaveProperty('disabled', false);
        expect(q('gj-coach')?.textContent).toContain('R1');
        expect(btn('R1')?.dataset.coach).toBe('true');

        click(btn('R1'));
        expect(q('gj-row-0')?.dataset.active).toBe('true');               // строка целиком, оба блока
        expect(q('gj-row-0')?.querySelectorAll('[data-cell]')).toHaveLength(4);
        expect(q('gj-coach')?.textContent).toContain('1/2');
        expect(btn('1/2')?.dataset.coach).toBe('true');

        click(btn('1/2'));
        expect(onMove).toHaveBeenCalledTimes(1);
        expect(rowText(0)).toBe('1 1/2 1/2 0');
        expect(rowText(1)).toBe('0 1 0 1');
        const target = container.querySelector<HTMLElement>('[data-coach-target="true"]');
        expect(target?.textContent).toBe('1/2');
        expect(target?.dataset.cell).toBe('0-1');
        expect(q('gj-coach')?.textContent).toMatch(/Под первой единицей уже стоит 0/);
    });

    it('подсказку можно скрыть; на других уровнях её нет', () => {
        render(0);
        click(q('gj-coach-hide'));
        expect(q('gj-coach')).toBeNull();
        act(() => root.unmount());
        root = createRoot(container);
        render(1);
        expect(q('gj-coach')).toBeNull();
    });

    it('проводка: сначала операция, потом строка', () => {
        const [first] = GAME_GUIDE.gauss_jordan.firstMove;
        expect(first.indexOf('Умножить')).toBeGreaterThanOrEqual(0);
        expect(first.indexOf('Умножить')).toBeLessThan(first.indexOf('R1'));
    });
});
