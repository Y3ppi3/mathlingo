// «Падение производных»: вводная и подсказки обещают ровно то, что делает игра.
// Неверный ответ — −5 очков, жизни целы. Пропуск (карточка упала без ответа) —
// −5 очков и −1 жизнь. Раньше проводка первого хода говорила «ошибка стоит
// одну [жизнь]», а сообщение о пропуске молчало о потерянной жизни.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DerivFall from './DerivFall';
import { GAME_GUIDE } from '../../games/guide';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BANK = [{ id: 'p', problem: 'x^2', options: ['2x', 'x'], answer: '2x', difficulty: 'easy' as const }];

let container: HTMLDivElement;
let root: Root;
const text = () => container.textContent ?? '';
const score = () => Number(text().match(/Счёт:\s*(\d+)/)?.[1]);
const hearts = () => (text().match(/❤️/g) ?? []).length;
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const option = (title: string) => container.querySelector<HTMLButtonElement>(`button[title="${title}"]`);

beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<DerivFall problemsSource={BANK} difficulty={1} timeLimit={120} />));
    const start = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Начать игру');
    act(() => start!.click());
    advance(3000);  // отсчёт 3-2-1
    advance(1000);  // первая карточка
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

describe('«Падение производных»: очки и жизни', () => {
    it('неверный ответ снимает 5 очков, но не жизнь', () => {
        act(() => option('2x')!.click());                 // +10
        expect(score()).toBe(10);
        advance(6000);                                    // следующая карточка (лёгкий темп)
        act(() => option('x')!.click());                  // неверно
        expect(score()).toBe(5);
        expect(hearts()).toBe(3);
        expect(text()).toContain('Неверно! −5 очков');
    });

    it('пропуск снимает 5 очков и одну жизнь — и сообщение говорит об обоих', () => {
        act(() => option('2x')!.click());                 // +10, чтобы штраф был виден
        advance(6000);
        expect(option('2x')).toBeTruthy();
        advance(8000 + 1200);                             // карточка упала без ответа
        expect(score()).toBe(5);
        expect(hearts()).toBe(2);
        expect(text()).toContain('−5 очков и −1 жизнь');
    });
});

describe('«Падение производных»: проводка не обещает лишнего', () => {
    const steps = GAME_GUIDE['deriv-fall'].firstMove.join(' ');

    it('за неверный ответ — очки, а жизнь уходит только за пропуск', () => {
        expect(steps).not.toMatch(/ошибка стоит одну/);
        expect(steps).toMatch(/неверный ответ[^.]*−5 очков/i);
        expect(steps).toMatch(/пропуск[^.]*жизн/i);
    });
});

describe('«Падение производных»: правила посреди раунда', () => {
    const clock = () => text().match(/(\d+:\d\d)/)?.[1];
    const help = () => container.querySelector<HTMLButtonElement>('button[aria-label="Как играть"]');
    const resume = () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Понятно, продолжаем');

    it('«?» ставит раунд на паузу: время, карточка и её таймер пропуска стоят; после закрытия — с того же места', () => {
        expect(option('2x')).toBeTruthy();                // карточка летит, ей осталось ~9,2 с
        advance(4000);
        const before = clock();
        act(() => help()!.click());
        expect(document.body.querySelector('[data-rules-root]')?.textContent).toContain('Правила:');
        advance(60_000);                                  // читаем правила минуту
        expect(clock()).toBe(before);                     // время не ушло
        expect(hearts()).toBe(3);                         // карточка не «упала» за время чтения
        expect(option('2x')).toBeTruthy();
        act(() => resume()!.click());
        expect(document.body.querySelector('[data-rules-root]')).toBeNull();
        advance(4000);
        expect(hearts()).toBe(3);                         // остаток ~5,2 с ещё не истёк
        advance(2000);
        expect(hearts()).toBe(2);                         // а теперь истёк — обычный пропуск
    });

    it('правила, открытые в первую секунду раунда: карточка не выходит под окном, а выходит сразу после', () => {
        act(() => root.unmount());
        root = createRoot(container);
        act(() => root.render(<DerivFall problemsSource={BANK} difficulty={1} timeLimit={120} />));
        act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Начать игру')!.click());
        advance(3000);                                    // отсчёт 3-2-1, раунд пошёл
        expect(option('2x')).toBeNull();                  // первая карточка — через 1 с
        const before = clock();
        act(() => help()!.click());
        advance(20_000);
        expect(option('2x')).toBeNull();
        expect(clock()).toBe(before);
        act(() => resume()!.click());
        expect(option('2x')).toBeTruthy();                // не ждём ещё 6 с до интервала
    });

    it('после обычной «Паузы» карточка тоже падает со штрафом (раньше зависала навсегда)', () => {
        const pause = () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Пауза' || b.textContent === 'Продолжить');
        advance(4000);
        act(() => pause()!.click());
        advance(30_000);
        expect(hearts()).toBe(3);
        act(() => pause()!.click());
        advance(6000);
        expect(hearts()).toBe(2);
    });
});
