// «Тангенс на бите»: пробный бит перед «Первым чартом». Шаг 1 — направление,
// шаг 2 — крутизна по «1 деление вправо, 2 вверх»; ошибка оставляет на том же
// шаге; после примера — обычный чарт; пропуск и повтор через «Как играть».
// Пример не трогает счёт, звёзды, прогресс и телеметрию (onMove/onComplete).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TangentBeatGame from './TangentBeatGame';
import { BEAT_CHARTS, getChartById } from '../../games/tangentBeat/levels';
import { answerFor, LANE_TITLE } from '../../games/tangentBeat/chart';
import { resetTangentBeatSessionForTests } from '../../games/tangentBeat/session';
import {
    TRIAL_BEAT, TRIAL_CHART, TRIAL_RISE, answerDirection, answerSteepness, createTrial, directionOf,
} from '../../games/tangentBeat/trial';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const first = getChartById('tb-1')!;
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const btn = (text: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };

function renderGame(level = first) {
    const handlers = { onMove: vi.fn(), onComplete: vi.fn(), onExit: vi.fn() };
    act(() => root.render(<TangentBeatGame level={level} {...handlers} />));
    // Вводное окно — раз за сессию модуля: в первом тесте оно есть, дальше может не быть.
    const intro = btn('Понятно, к пробному биту') ?? btn('Понятно, размечаем');
    if (intro) click(intro);
    return handlers;
}

beforeEach(() => {
    resetTangentBeatSessionForTests();
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

describe('пробный бит: правила', () => {
    it('бит — посреди первого отрезка «Первого чарта», подъём 2 на 1 деление', () => {
        expect(TRIAL_CHART.title).toBe('Первый чарт');
        expect(TRIAL_RISE).toBe(2);
        expect(answerFor(TRIAL_CHART.profile, TRIAL_BEAT)).toBe('steepUp');
        expect(directionOf('steepUp')).toBe('up');
    });

    it('шаг 1: «прямо» и «вниз» — объяснение и тот же шаг; «вверх» — к шагу 2', () => {
        for (const wrong of ['flat', 'down'] as const) {
            const s = answerDirection(createTrial(), wrong);
            expect(s.step).toBe(1);
            expect(s.answer?.correct).toBe(false);
            expect(s.answer?.explanation).toContain('правый конец отрезка выше левого');
        }
        const ok = answerDirection(createTrial(), 'up');
        expect(ok.step).toBe(2);
        expect(ok.answer?.explanation).toContain('«вверх»');
    });

    it('шаг 2: подъём на 1 — «вверх», на 2 — «круто вверх»; ошибка оставляет на шаге', () => {
        const s2 = answerDirection(createTrial(), 'up');
        const wrong = answerSteepness(s2, 'up');
        expect(wrong.step).toBe(2);
        expect(wrong.answer?.correct).toBe(false);
        expect(wrong.answer?.explanation).toContain(`Подъём на 1 за одно деление вправо — «${LANE_TITLE.up}», подъём на 2 — «${LANE_TITLE.steepUp}»`);
        const ok = answerSteepness(wrong, 'steepUp');
        expect(ok.step).toBe('done');
        expect(ok.answer?.explanation).toContain('1 деление вправо — 2 вверх');
        expect(ok.answer?.explanation).toContain('подъём на 2 — «круто вверх»');
    });
});

describe('пробный бит в игре', () => {
    it('оба шага с ошибкой и повтором, затем обычный чарт; метроном и счёт не тронуты', () => {
        const h = renderGame();
        expect(q('beat-trial')).toBeTruthy();
        expect(q('beat-trial-segment')).toBeTruthy();
        expect(q('beat-trial-point')).toBeTruthy();
        expect(q('beat-trial-rise')).toBeNull();                       // стрелки — только на шаге 2
        expect(container.textContent).not.toContain('Запустить метроном');

        click(q('beat-trial-dir-flat'));
        expect(q('beat-trial-feedback')?.dataset.correct).toBe('false');
        expect(q('beat-trial-dir-up')).toBeTruthy();                   // тот же шаг
        click(q('beat-trial-dir-up'));
        expect(q('beat-trial-feedback')?.dataset.correct).toBe('true');

        expect(q('beat-trial-rise')?.textContent).toContain('1 деление вправо');
        expect(q('beat-trial-rise')?.textContent).toContain('2 вверх');
        click(q('beat-trial-lane-up'));
        expect(q('beat-trial-feedback')?.dataset.correct).toBe('false');
        expect(q('beat-trial-feedback')?.textContent).toContain('подъём на 2 — «круто вверх»');
        expect(q('beat-trial-continue')).toBeNull();
        click(q('beat-trial-lane-steepUp'));
        expect(q('beat-trial-feedback')?.dataset.correct).toBe('true');

        click(q('beat-trial-continue'));
        expect(q('beat-trial')).toBeNull();
        expect(container.textContent).toContain(first.title);
        expect(container.textContent).toContain('Запустить метроном');
        expect(container.querySelectorAll('button[aria-label^="Бит "][aria-label$="не отмечен"]')).toHaveLength(first.beats.length);
        expect(h.onMove).not.toHaveBeenCalled();
        expect(h.onComplete).not.toHaveBeenCalled();
    });

    it('пример можно пропустить; повтор — через «Как играть», разметка чарта сохраняется', () => {
        const h = renderGame();
        click(q('beat-trial-skip'));
        expect(q('beat-trial')).toBeNull();
        click(btn('вниз'));                                             // одна отметка в обычном чарте
        expect(h.onMove).toHaveBeenCalledTimes(1);

        click(container.querySelector('button[aria-label="Как играть"]'));
        click(q('beat-trial-replay'));
        expect(q('beat-trial')).toBeTruthy();
        click(q('beat-trial-dir-up'));
        click(q('beat-trial-lane-steepUp'));
        click(q('beat-trial-continue'));

        expect(container.querySelector('button[aria-label="Бит 1, отмечено: вниз"]')).toBeTruthy();
        expect(h.onMove).toHaveBeenCalledTimes(1);
        expect(h.onComplete).not.toHaveBeenCalled();
    });

    it('в той же сессии «Первый чарт» открывается сразу, а на других чартах примера нет', () => {
        renderGame();
        click(q('beat-trial-skip'));
        act(() => root.unmount());
        root = createRoot(container);
        renderGame();
        expect(q('beat-trial')).toBeNull();

        resetTangentBeatSessionForTests();
        for (const chart of BEAT_CHARTS.filter((c) => c.level_id !== 'tb-1')) {
            act(() => root.unmount());
            root = createRoot(container);
            renderGame(chart);
            expect(q('beat-trial')).toBeNull();
            click(container.querySelector('button[aria-label="Как играть"]'));
            expect(q('beat-trial-replay')).toBeNull();
        }
    });
});
