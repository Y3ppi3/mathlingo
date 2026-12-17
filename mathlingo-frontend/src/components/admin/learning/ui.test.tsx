// Окно админки: ввод в поле не теряется при перерисовке, Escape закрывает.
import { describe, expect, it, vi } from 'vitest';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Modal } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ onClose }: { onClose: () => void }) {
    const [value, setValue] = useState('');
    return (
        <Modal title="t" onClose={() => onClose()}>
            <input aria-label="field" value={value} onChange={(e) => setValue(e.target.value)} />
            <span data-value>{value}</span>
        </Modal>
    );
}

describe('Modal', () => {
    it('фокус остаётся в поле после перерисовки; Escape закрывает', () => {
        const el = document.createElement('div');
        document.body.appendChild(el);
        const root = createRoot(el);
        const onClose = vi.fn();
        act(() => root.render(<Harness onClose={onClose} />));
        const input = el.querySelector('input')!;
        expect(document.activeElement).toBe(input);
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        act(() => { setter.call(input, 'ab'); input.dispatchEvent(new Event('input', { bubbles: true })); });
        expect(el.querySelector('[data-value]')!.textContent).toBe('ab');
        expect(document.activeElement).toBe(input);
        act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
        expect(onClose).toHaveBeenCalledTimes(1);
        act(() => root.unmount());
        el.remove();
    });
});
