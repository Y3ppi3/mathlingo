// «Взлом: Эшелон». Нажатие на токен сразу применяет операцию и тратит ход —
// строку отдельно не выбирают. Ближайшая цель «Первой ступени» подсвечена:
// нижняя левая 1 должна стать 0. Про скан говорится только там, где он есть.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BreachEchelonGame from './BreachEchelonGame';
import { getLevelById } from '../../games/breachEchelon/levels';
import { nextEchelonTarget } from '../../games/breachEchelon/coach';
import { GAME_GUIDE } from '../../games/guide';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const q = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const btn = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };

/** Рендер уровня; возвращает текст вводной (если она показалась) и колбэки. */
function render(id: string) {
    const onMove = vi.fn();
    act(() => root.render(<BreachEchelonGame level={getLevelById(id)!} onMove={onMove} />));
    const go = btn('Понятно, начинаем');
    const intro = go ? container.textContent ?? '' : null;
    if (go) click(go);
    return { onMove, intro };
}

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('«Первая ступень»: токен сразу тратит ход, цель — 0 слева внизу', () => {
    it('ближайшая цель вычисляется по матрице', () => {
        const level = getLevelById('be-1')!;
        expect(level.title).toBe('Первая ступень');
        expect(nextEchelonTarget(level.initial, level.layout.size)).toEqual({ row: 1, col: 0 });
    });

    it('подсказка и подсветка; R2 −= R1 сразу меняет строку и тратит ход', () => {
        const { onMove, intro } = render('be-1');
        expect(intro ?? '').not.toMatch(/скан/i);                       // сканов на уровне нет
        expect(q('breach-token-note')?.textContent).toMatch(/сразу применяет.*тратит ход/);
        expect(q('breach-token-note')?.textContent).not.toMatch(/скан/i);
        expect(q('breach-target')?.textContent).toMatch(/R2.*1.*0/);
        const cell = container.querySelector<HTMLElement>('[data-target-cell="true"]');
        expect(cell?.textContent).toBe('1');
        expect(container.textContent).toContain('4 из 4');

        click(btn('R2 −= R1'));
        expect(onMove).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain('3 из 4');              // ход потрачен сразу
        // R2 = (1, 1) − (2, 1) = (−1, 0): строка изменилась, но под ведущей 2 всё ещё не 0.
        expect(container.querySelector<HTMLElement>('[data-target-cell="true"]')?.textContent).toBe('-1');
    });

    it('после R1 ↔ R2 и R2 −= 2·R1 цель закрыта и подсветка гаснет', () => {
        render('be-1');
        click(btn('R1 ↔ R2'));
        expect(container.querySelector<HTMLElement>('[data-target-cell="true"]')?.textContent).toBe('2');
        click(btn('R2 −= 2·R1'));
        expect(q('breach-target')).toBeNull();
    });

    it('на уровне со сканами объяснение скана есть и на поле', () => {
        const level = getLevelById('be-3')!;
        expect(level.scanLimit).toBeGreaterThan(0);
        render('be-3');
        expect(q('breach-scan-note')?.textContent).toMatch(/не тратит ход/);
    });

    it('проводка не просит выбирать строку и не говорит о скане', () => {
        const steps = GAME_GUIDE.breach_echelon.firstMove.join(' ');
        expect(steps).not.toMatch(/Выберите токен и строку/);
        expect(steps).not.toMatch(/скан/i);
        expect(steps).toMatch(/сразу/);
    });
});
