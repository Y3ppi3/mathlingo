// «Тормози по касательной»: пробный пример на двух соседних участках первой
// трассы. Тормоз −2 за участок: со скорости 6 к пределу 3 за один участок не
// успеть — скорость снижают заранее, на уч. 3. Пример отдельный: план трассы,
// звёзды, счёт и прогресс не меняются.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BrakeLineGame from './BrakeLineGame';
import { BRAKE_TRACKS, getTrackById } from '../../games/brakeLine/levels';
import { resetBrakeLineSessionForTests } from '../../games/brakeLine/session';
import {
    BEST_BEFORE_TURN, TRIAL_FIRST, TRIAL_RULES, createTrialPlan, nudgeTrial, trialProblems, trialVerdict,
} from '../../games/brakeLine/trial';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const btn = (text: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };
const aria = (label: string) => container.querySelector<HTMLElement>(`button[aria-label="${label}"]`);

function render(id: string) {
    const handlers = { onMove: vi.fn(), onComplete: vi.fn() };
    act(() => root.render(<BrakeLineGame level={getTrackById(id)!} {...handlers} />));
    const intro = btn('Понятно, к примеру') ?? btn('Понятно, поехали');
    if (intro) click(intro);
    return handlers;
}

beforeEach(() => {
    resetBrakeLineSessionForTests();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('пробный пример: правила игры на двух участках', () => {
    it('это участки 3 и 4 первой трассы: пределы 6 и 3, тормоз 2', () => {
        const track = BRAKE_TRACKS[0];
        expect(track.limits.slice(TRIAL_FIRST - 1, TRIAL_FIRST + 1)).toEqual([6, 3]);
        expect(TRIAL_RULES).toMatchObject({ limits: [6, 3], startSpeed: 6, brakeDown: 2 });
        expect(BEST_BEFORE_TURN).toBe(5);
        expect(track.allowed[TRIAL_FIRST - 1]).toBe(5);   // обратный проход игры даёт то же
    });

    it('6 → 3 — нарушение на уч. 4; 5 на уч. 3 его убирает; 4 — без нарушений, но медленнее', () => {
        const start = createTrialPlan();
        expect(trialProblems(start)).toEqual([
            expect.objectContaining({ segment: 3, kind: 'brake', message: 'сброс с 6 до 3 — больше, чем −2 за участок' }),
        ]);
        const five = nudgeTrial(start, -1);
        expect(trialProblems(five)).toEqual([]);
        expect(trialVerdict(five)).toMatchObject({ clean: true, best: true });
        expect(trialVerdict(five).explanation).toContain('Изменилось одно число — на уч. 3, а нарушение пропало на уч. 4');
        expect(trialVerdict(nudgeTrial(five, -1))).toMatchObject({ clean: true, best: false });
        expect(trialProblems(nudgeTrial(start, 1))[0]).toMatchObject({ segment: 2, kind: 'limit' });
    });

    it('пересолили с торможением (6 → 3 или 6 → 1 на уч. 3): подсказка про уч. 3 и «поднимите», не «снизьте»', () => {
        for (const plan of [[3, 3], [1, 3]]) {
            const [first] = trialProblems(plan);
            expect(first).toMatchObject({ segment: 2, kind: 'brake' });
            const { clean, explanation } = trialVerdict(plan);
            expect(clean).toBe(false);
            expect(explanation).toContain('уч. 3');
            expect(explanation).toMatch(/поднимите скорость на уч. 3/i);
            expect(explanation).not.toMatch(/снизьте/i);
        }
    });
});

describe('пробный пример в игре', () => {
    it('ошибка видна в предпросмотре, исправление на уч. 3, затем обычная трасса нетронута', () => {
        const h = render('bl-1');
        expect(q('brake-trial')).toBeTruthy();
        expect(q('brake-trial-seg-4')?.dataset.problem).toBe('true');
        expect(q('brake-trial-problems')?.textContent).toContain('Участок 4: сброс с 6 до 3 — больше, чем −2 за участок');
        expect(q('brake-trial-continue')).toBeNull();

        click(aria('Участок 3: быстрее'));                                  // хуже: вылет на уч. 3
        expect(q('brake-trial-seg-3')?.dataset.problem).toBe('true');
        click(aria('Участок 3: медленнее'));
        click(aria('Участок 3: медленнее'));                                // 5
        expect(q('brake-trial-problems')).toBeNull();
        expect(q('brake-trial-feedback')?.dataset.best).toBe('true');

        click(q('brake-trial-continue'));
        expect(q('brake-trial')).toBeNull();
        const speeds = [...container.querySelectorAll('.font-mono.text-lg')].map((e) => e.textContent);
        expect(speeds).toEqual(Array(getTrackById('bl-1')!.segments).fill('1'));   // план трассы не тронут
        expect(h.onMove).not.toHaveBeenCalled();
        expect(h.onComplete).not.toHaveBeenCalled();
    });

    it('пропуск и повтор через «Как играть»; на других трассах примера нет', () => {
        const h = render('bl-1');
        click(q('brake-trial-skip'));
        click(aria('Участок 2: быстрее'));                                    // ход в настоящем плане
        expect(h.onMove).toHaveBeenCalledTimes(1);
        click(container.querySelector('button[aria-label="Как играть"]'));
        click(q('brake-trial-replay'));
        click(aria('Участок 3: медленнее'));
        click(q('brake-trial-continue'));
        expect(h.onMove).toHaveBeenCalledTimes(1);
        const speeds = [...container.querySelectorAll('.font-mono.text-lg')].map((e) => e.textContent);
        expect(speeds[1]).toBe('2');                                          // ход сохранился

        act(() => root.unmount());
        root = createRoot(container);
        resetBrakeLineSessionForTests();
        render('bl-2');
        expect(q('brake-trial')).toBeNull();
        click(container.querySelector('button[aria-label="Как играть"]'));
        expect(q('brake-trial-replay')).toBeNull();
    });
});

describe('повтор примера посреди раунда', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('часы раунда стоят, пока открыт пример, и не обнуляются: время заезда — только время на поле', () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const h = render('bl-1');                           // правила → пример
        expect(q('brake-trial')).toBeTruthy();
        vi.setSystemTime(3_000);
        click(q('brake-trial-skip'));                        // на поле с 3 с
        click(aria('Участок 1: медленнее'));                 // ход раунда
        expect(h.onMove).toHaveBeenCalledTimes(1);
        const plan = q('brake-trial') ? null : container.textContent;

        vi.setSystemTime(13_000);                            // 10 с на поле
        click(aria('Как играть'));
        click(q('brake-trial-replay'));
        vi.setSystemTime(20_000);                            // 7 с в примере — не в зачёт
        click(q('brake-trial-skip'));
        expect(container.textContent).toBe(plan);            // план раунда на месте

        vi.setSystemTime(25_000);                            // ещё 5 с на поле
        click(btn('Заезд'));
        expect(h.onComplete).toHaveBeenCalledTimes(1);
        expect(h.onComplete.mock.calls[0][0].timeMs).toBe(15_000);
    });
});
