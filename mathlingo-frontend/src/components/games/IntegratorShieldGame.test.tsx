// «Щит интегратора»: заряд минуты удара успевает до урона. В «Первом залпе»
// по 3 плитки на 3-й и 4-й минутах покрывают удар силой 6 на 4-й — а проводка
// раньше велела раскладывать плитки «левее удара», вводная — считать «плитки
// слева от минуты». Теперь одна и та же фраза стоит во вводной и на поле.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import IntegratorShieldGame from './IntegratorShieldGame';
import { getLevelById } from '../../games/integratorShield/levels';
import { CHARGE_RULE, simulate } from '../../games/integratorShield/wave';
import { GAME_GUIDE } from '../../games/guide';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const first = getLevelById('is-1')!;
let container: HTMLDivElement;
let root: Root;
const click = (sel: string) => {
    const el = container.querySelector<HTMLElement>(sel);
    expect(el, sel).toBeTruthy();
    act(() => el!.click());
};

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('«Первый залп»: заряд минуты удара учитывается до урона', () => {
    it('движок: 3 + 3 на 3-й и 4-й минутах держат удар 6 на 4-й', () => {
        expect(first.title).toBe('Первый залп');
        const outcome = simulate(first, [0, 0, 3, 3, 0, 0]);
        expect(outcome.breaches).toEqual([]);
        expect(outcome.chargedAt[4]).toBe(6);
    });

    it('одна формулировка во вводной и на поле; на поле видно «6→0» без пробоя', () => {
        act(() => root.render(<IntegratorShieldGame level={first} />));
        const intro = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Понятно, к щиту');
        if (intro) {
            expect(container.textContent).toContain(CHARGE_RULE);
            act(() => intro.click());
        }
        expect(container.querySelector('[data-testid="shield-charge-rule"]')?.textContent).toContain(CHARGE_RULE);

        click('button[aria-label="Минута 3: поставить 3"]');
        click('button[aria-label="Минута 4: поставить 3"]');
        expect(container.textContent).toContain('6→0');
        expect(container.textContent).not.toMatch(/пробой на 4-й минуте/i);

        click('button[aria-label="Как играть"]');
        expect(container.textContent).toContain(CHARGE_RULE);
    });

    it('проводка не велит ставить плитки строго левее удара', () => {
        const steps = GAME_GUIDE.integrator_shield.firstMove.join(' ');
        expect(steps).not.toMatch(/левее/);
        expect(steps).toMatch(/включительно/);
    });
});
