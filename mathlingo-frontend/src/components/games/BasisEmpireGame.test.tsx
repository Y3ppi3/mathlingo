// «Империя базисов», «Первая смена». Снятие цеха — тоже ход: счётчик растёт
// с 1/2 до 2/2. Подпись «снять (−1 ход)» читалась как «вернёт ход» — теперь
// «Снять · ещё один ход». В предпросмотре места для цеха подписаны ресурсы.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BasisEmpireGame from './BasisEmpireGame';
import { orderById } from '../../games/basisEmpire/levels';
import { workshopById } from '../../games/basisEmpire/workshops';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const btn = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };
const moves = () => container.textContent?.match(/ХОДЫ\s*(\d+)\s*\/\s*(\d+)/)?.slice(1).join('/');

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('«Первая смена»: цена снятия и предпросмотр', () => {
    it('предпросмотр подписан; «Снять · ещё один ход» меняет 1/2 на 2/2', () => {
        const order = orderById('bs-1')!;
        expect(order.spec.title).toBe('Первая смена');
        const onMove = vi.fn();
        act(() => root.render(<BasisEmpireGame order={order} onMove={onMove} />));
        const go = btn('Понятно, к конвейеру');
        if (go) click(go);

        click(btn(workshopById('smelter').name));
        const slot = container.querySelector<HTMLElement>('[data-testid="basis-slot-preview"]');
        expect(slot?.textContent).toMatch(/золото/);
        expect(slot?.textContent).toMatch(/кристаллы/);
        expect(slot?.textContent).toMatch(/эссенция/);

        click(btn('сюда'));
        expect(moves()).toBe('1/2');
        expect(container.textContent).not.toContain('−1 ход');
        const remove = btn('Снять · ещё один ход');
        expect(remove).toBeTruthy();
        click(remove);
        expect(moves()).toBe('2/2');
        expect(onMove).toHaveBeenLastCalledWith('remove');
    });
});
