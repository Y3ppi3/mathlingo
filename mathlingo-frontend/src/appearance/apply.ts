// src/appearance/apply.ts — перенос настроек на <html>. Повторяет
// public/theme-init.js (проверяется тестом appearance.test.ts на одинаковость).
//   .dark                       — тёмная схема (обычная схема Tailwind);
//   data-style="glass|soft|minimal" — нет атрибута = Classic (текущий CSS);
//   data-accent="violet|…"      — нет атрибута = фирменный indigo;
//   .ml-reduce-motion / .ml-reduce-transparency — выбор пользователя
//   («как в системе» обрабатывают медиазапросы CSS).
import { type Appearance } from './registry';

export const DARK_QUERY = '(prefers-color-scheme: dark)';

export function systemDark(): boolean {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches;
}

export function resolvedScheme(a: Appearance, osDark = systemDark()): 'light' | 'dark' {
    return a.scheme === 'system' ? (osDark ? 'dark' : 'light') : a.scheme;
}

export function applyAppearance(a: Appearance, root: HTMLElement = document.documentElement, osDark = systemDark()): void {
    const dark = resolvedScheme(a, osDark) === 'dark';
    root.classList.toggle('dark', dark);
    root.style.colorScheme = dark ? 'dark' : 'light';
    if (a.style === 'classic') root.removeAttribute('data-style'); else root.setAttribute('data-style', a.style);
    if (a.accent === 'indigo') root.removeAttribute('data-accent'); else root.setAttribute('data-accent', a.accent);
    root.classList.toggle('ml-reduce-motion', a.motion === 'reduced');
    root.classList.toggle('ml-reduce-transparency', a.transparency === 'reduced');
}

/** Игровые экраны и тренажёр: стили не накладывают прозрачность и размытие. */
export const isGamePath = (p: string) => /^\/games\/(?!leaderboard\/?$)[^/]+/.test(p) || /^\/exam\//.test(p);
