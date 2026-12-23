// «Вилка дождя», первый сезон: подсказка на месте у первого участка 0–2 ч.
// Замеры 0 и 2 мм/ч обведены на графике, дождь усиливается — значит вклад
// участка между 0 × 2 = 0 и 2 × 2 = 4 мм. Ученик сам сужает верхнюю границу
// (обычный ход раунда) и сразу видит пересчёт вклада, прямоугольника и вилки.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RainBracketGame from './RainBracketGame';
import { getLevelById } from '../../games/rainBracket/levels';
import { resetRainBracketSessionForTests } from '../../games/rainBracket/session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const q = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const btn = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };
const aria = (label: string) => container.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
const fork = () => container.textContent?.match(/Вилка:\s*([\d.]+)\s*…\s*([\d.]+)\s*мм/)?.slice(1).join('…');

function render(id: string) {
    const handlers = { onBound: vi.fn(), onComplete: vi.fn() };
    act(() => root.render(<RainBracketGame level={getLevelById(id)!} {...handlers} />));
    const go = btn('Понятно, к прогнозу');
    if (go) click(go);
    return handlers;
}

beforeEach(() => {
    resetRainBracketSessionForTests();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('«Первый ливень»: первый участок с подсказкой', () => {
    it('замеры → границы → вклад; одно нажатие ‹ сужает верх до 2 и пересчитывает всё', () => {
        const level = getLevelById('rb-1')!;
        expect(level.title).toBe('Первый ливень');
        const h = render('rb-1');
        const coach = q('rain-coach')!;
        expect(coach.dataset.step).toBe('narrow');
        expect(coach.textContent).toContain('0 мм/ч в начале и 2 мм/ч');
        expect(coach.textContent).toContain('от 0 × 2 = 0 до 2 × 2 = 4 мм');
        expect(coach.textContent).toContain('Сейчас сверху 20 — вклад до 40 мм');
        expect(container.querySelectorAll('[data-testid="rain-coach-dot"]')).toHaveLength(2);
        expect(q('rain-coach-rect')?.getAttribute('data-high')).toBe('20');
        const before = fork();

        click(aria('0–2 ч: верхняя граница ниже'));
        expect(h.onBound).toHaveBeenCalledWith(0, 2, 'high', 2);           // обычный ход раунда
        expect(q('rain-coach')?.dataset.step).toBe('done');
        expect(q('rain-coach')?.textContent).toContain('вклад участка — 0…4 мм');
        expect(q('rain-coach')?.textContent).toContain('сузилась на 36 мм');
        expect(q('rain-coach-rect')?.getAttribute('data-high')).toBe('2');
        expect(container.textContent).toContain('вклад 0…4 мм');
        const [lo0, hi0] = before!.split('…').map(Number);
        expect(fork()).toBe(`${lo0}…${hi0 - 36}`);

        click(q('rain-coach-done'));
        expect(q('rain-coach')).toBeNull();
        expect(h.onComplete).not.toHaveBeenCalled();
        // остальные участки ученик правит сам: подсказки у них нет
        expect(aria('2–4 ч: верхняя граница ниже')).toBeTruthy();
    });

    it('верх ниже замера (2 → 0): подсказка объясняет и просит поднять, а не «Пересчитано»', () => {
        render('rb-1');
        // Степпер пересоздаётся на каждом рендере — кнопки ищем заново.
        const down = () => aria('0–2 ч: верхняя граница ниже')!;
        const up = () => aria('0–2 ч: верхняя граница выше')!;
        const high = () => q('rain-coach-rect')?.getAttribute('data-high');
        click(down());
        expect(q('rain-coach-rect')?.getAttribute('data-high')).toBe('2');
        expect(q('rain-coach')?.textContent).toContain('0…4 мм');
        click(down());
        expect(high()).toBe('0');

        const coach = q('rain-coach')!;
        expect(coach.dataset.step).toBe('below');
        expect(coach.textContent).toContain('Сверху 0 — ниже замера');
        expect(coach.textContent).toContain('до 2 × 2 = 4 мм');
        expect(coach.textContent).toMatch(/поднимите границу до 2/);
        expect(coach.textContent).not.toContain('Пересчитано');
        expect(up().className).toContain('animate-pulse');
        expect(down().className).not.toContain('animate-pulse');
        // Причина — рядом с кнопкой ›, в том же куске, а не в начале карточки;
        // кнопки границ — 44×44 (h-11 w-11).
        expect(coach.closest('[role="group"]')).toBe(up().closest('[role="group"]'));
        expect(up().className).toMatch(/\bh-11\b.*\bw-11\b/);
        expect(down().className).toMatch(/\bh-11\b.*\bw-11\b/);

        click(up());
        expect(high()).toBe('2');
        expect(q('rain-coach')?.dataset.step).toBe('done');
        expect(q('rain-coach')?.textContent).toContain('вклад участка — 0…4 мм');
    });

    it('низ выше замера (0 → 2): «снизу выше замера», мигает ‹ у «снизу»', () => {
        render('rb-1');
        click(aria('0–2 ч: верхняя граница ниже'));                  // верх 20 → 2
        click(aria('0–2 ч: нижняя граница выше'));                   // низ 0 → 2
        const coach = q('rain-coach')!;
        expect(coach.dataset.step).toBe('above');
        expect(coach.textContent).toContain('Снизу 2 — выше замера');
        expect(coach.textContent).toMatch(/опустите границу до 0/);
        expect(aria('0–2 ч: нижняя граница ниже')!.className).toContain('animate-pulse');
        click(aria('0–2 ч: нижняя граница ниже'));
        expect(q('rain-coach')?.dataset.step).toBe('done');
    });

    it('после итога повтор подсказки не предлагается, результат на месте', () => {
        const h = render('rb-1');
        click(q('rain-coach-skip'));
        click(btn('Пустить дождь'));
        expect(h.onComplete).toHaveBeenCalledTimes(1);
        click(container.querySelector('button[aria-label="Как играть"]'));
        expect(q('rain-coach-replay')).toBeNull();
        expect(q('rain-coach-after')?.textContent).toContain('только на поле');
        click(btn('Понятно, к прогнозу'));
        expect(q('rain-coach')).toBeNull();
        expect(btn('Ещё раз')).toBeTruthy();                      // итог раунда не потерян
        expect(h.onComplete).toHaveBeenCalledTimes(1);
    });

    it('пропуск и повтор через «Как играть»; на других сезонах подсказки нет', () => {
        render('rb-1');
        click(q('rain-coach-skip'));
        expect(q('rain-coach')).toBeNull();
        click(container.querySelector('button[aria-label="Как играть"]'));
        click(q('rain-coach-replay'));
        expect(q('rain-coach')?.dataset.step).toBe('narrow');

        act(() => root.unmount());
        root = createRoot(container);
        resetRainBracketSessionForTests();
        render('rb-2');
        expect(q('rain-coach')).toBeNull();
    });
});
