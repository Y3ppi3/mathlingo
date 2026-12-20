// useReducedMotion: системная настройка или «Уменьшить движение» в профиле (класс на <html>).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useReducedMotion } from './useMotion';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let value: boolean | null = null;
function Probe() { value = useReducedMotion(); return null; }
const mm = (matches: boolean) => vi.fn().mockReturnValue({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;

afterEach(() => { document.documentElement.classList.remove('ml-reduce-motion'); });

it('следит за классом профиля без перезагрузки', async () => {
    window.matchMedia = mm(false);
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); });
    expect(value).toBe(false);
    await act(async () => { document.documentElement.classList.add('ml-reduce-motion'); await new Promise((r) => setTimeout(r, 0)); });
    expect(value).toBe(true);
    await act(async () => { document.documentElement.classList.remove('ml-reduce-motion'); await new Promise((r) => setTimeout(r, 0)); });
    expect(value).toBe(false);
    act(() => root.unmount());
});

it('системная настройка тоже даёт true', async () => {
    window.matchMedia = mm(true);
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); });
    expect(value).toBe(true);
    act(() => root.unmount());
});
