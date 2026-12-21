// Окно правил: приложение под ним недоступно (inert), Escape и Tab работают
// внутри окна, фокус возвращается к «?», а кнопка продолжения вынесена из
// прокручиваемой части.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RulesFooter, RulesHelpButton, RulesModal, RulesResumeButton } from './RulesModal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let appRoot: HTMLDivElement;
let root: Root;
let closes = 0;

function Harness() {
    const [open, setOpen] = useState(false);
    const close = () => { closes += 1; setOpen(false); };
    return (
        <>
            <button type="button" data-testid="header-link">Шапка</button>
            <RulesHelpButton onClick={() => setOpen(true)} />
            {open && (
                <RulesModal onClose={close}>
                    <p>Длинные правила</p>
                    <RulesFooter>
                        <RulesResumeButton onClick={close} />
                        <button type="button">Ещё раз</button>
                    </RulesFooter>
                </RulesModal>
            )}
        </>
    );
}

const help = () => document.querySelector<HTMLButtonElement>('button[aria-label="Как играть"]')!;
const dialog = () => document.querySelector<HTMLElement>('[data-rules-root]');
const key = (k: string, shift = false) => act(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true, cancelable: true }));
});

beforeEach(() => {
    closes = 0;
    appRoot = document.createElement('div');
    appRoot.id = 'root';
    document.body.appendChild(appRoot);
    root = createRoot(appRoot);
    act(() => root.render(<Harness />));
    help().focus();
    act(() => help().click());
});
afterEach(() => { act(() => root.unmount()); appRoot.remove(); });

describe('RulesModal', () => {
    it('открыто — #root inert, страница не прокручивается, окно вне #root, фокус в тексте', () => {
        expect(appRoot.hasAttribute('inert')).toBe(true);
        expect(document.body.style.overflow).toBe('hidden');
        expect(appRoot.contains(dialog())).toBe(false);
        expect(document.activeElement?.hasAttribute('data-rules-body')).toBe(true);
    });

    it('кнопки продолжения — в закреплённом подвале, не в прокручиваемом тексте', () => {
        const body = document.querySelector('[data-rules-body]')!;
        const footer = document.querySelector('[data-rules-footer]')!;
        expect(body.textContent).toContain('Длинные правила');
        expect(body.textContent).not.toContain('Понятно');
        expect(footer.textContent).toContain('Понятно, продолжаем');
    });

    it('Tab и Shift+Tab ходят по кругу внутри окна', () => {
        // В jsdom нет раскладки: offsetParent всегда null, и видимые кнопки
        // выглядели бы скрытыми. В браузере ловушку проверяет e2e (R8).
        const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')!;
        Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentElement; } });
        try {
            const buttons = [...dialog()!.querySelectorAll('button')];
            buttons[buttons.length - 1].focus();
            key('Tab');
            expect(document.activeElement).toBe(buttons[0]);
            key('Tab', true);
            expect(document.activeElement).toBe(buttons[buttons.length - 1]);
        } finally {
            Object.defineProperty(HTMLElement.prototype, 'offsetParent', desc);
        }
    });

    it('Escape закрывает один раз, снимает inert и возвращает фокус к «?»', () => {
        key('Escape');
        expect(closes).toBe(1);
        expect(dialog()).toBeNull();
        expect(appRoot.hasAttribute('inert')).toBe(false);
        expect(document.body.style.overflow).toBe('');
        expect(document.activeElement).toBe(help());
    });

    it('Escape не доходит до обработчиков страницы (меню профиля и т. п.)', () => {
        let seen = 0;
        const onDoc = (e: KeyboardEvent) => { if (e.key === 'Escape') seen += 1; };
        document.addEventListener('keydown', onDoc);
        key('Escape');
        document.removeEventListener('keydown', onDoc);
        expect(seen).toBe(0);
    });
});
