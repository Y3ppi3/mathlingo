// Правила «Как играть» с клавиатуры: открытие кнопкой переносит фокус в
// правила, Escape закрывает как «Понятно», Tab в окне ходит по кругу,
// закрытие возвращает фокус к «?». Первый показ при входе фокус не трогает.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useRulesDialog } from './useRulesDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const q = (sel: string) => container.querySelector<HTMLElement>(sel);
const key = (k: string, shiftKey = false) => act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true }));
});

// jsdom не считает раскладку: offsetParent всегда null — делаем элементы «видимыми».
Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return document.body; } });

const Game = ({ initial, modal }: { initial: boolean; modal: boolean }) => {
    const [open, setOpen] = useState(initial);
    const ref = useRulesDialog(open, () => setOpen(false), { modal });
    const rules = (
        <div ref={ref} tabIndex={-1} data-rules-root>
            <button type="button" id="first">ссылка</button>
            <button type="button" id="ok" onClick={() => setOpen(false)}>Понятно</button>
        </div>
    );
    if (open && !modal) return rules;              // экран правил вместо поля
    return (
        <div>
            <button type="button" aria-label="Как играть" onClick={() => setOpen(true)}>?</button>
            <button type="button" id="move">ход</button>
            {open && rules}
        </div>
    );
};

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe.each([true, false])('useRulesDialog (modal=%s)', (modal) => {
    it('вход в игру: правила в фокусе, Escape закрывает, фокус к «?» не прыгает', () => {
        act(() => root.render(<Game initial modal={modal} />));
        expect(document.activeElement).toBe(q('[data-rules-root]'));
        key('Escape');
        expect(q('[data-rules-root]')).toBeNull();
        expect(document.activeElement).not.toBe(q('button[aria-label="Как играть"]'));
    });

    it('«?» → фокус в правилах → Escape → фокус снова на «?»', () => {
        act(() => root.render(<Game initial={false} modal={modal} />));
        const help = q('button[aria-label="Как играть"]')!;
        help.focus();
        act(() => help.click());
        expect(document.activeElement).toBe(q('[data-rules-root]'));
        key('Escape');
        expect(q('[data-rules-root]')).toBeNull();
        expect(document.activeElement).toBe(q('button[aria-label="Как играть"]'));
    });
});

describe('ловушка Tab в модальном окне', () => {
    it('с последней кнопки Tab идёт на первую, Shift+Tab с первой — на последнюю', () => {
        act(() => root.render(<Game initial modal />));
        q('#ok')!.focus();
        key('Tab');
        expect(document.activeElement?.id).toBe('first');
        key('Tab', true);
        expect(document.activeElement?.id).toBe('ok');
    });
});
