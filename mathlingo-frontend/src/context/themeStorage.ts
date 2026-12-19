// src/context/themeStorage.ts
//
// Хранение темы (D5 в docs/PLATFORM_AUDIT.md). Раньше класс .dark на <html>
// включал СВЕТЛЫЙ вид, хотя компоненты написаны в обычной схеме Tailwind
// (`bg-white dark:bg-gray-800`) — сохранённое «light» на деле давало тёмный
// экран. Теперь .dark = тёмная тема, значение хранится под новым ключом.
// Старый ключ «theme» не меняется и не удаляется: из него однократно
// берётся то, что пользователь ВИДЕЛ (значение переворачивается), чтобы
// после обновления вид не изменился. Та же логика — в public/theme-init.js.
export type Theme = 'light' | 'dark';

export const THEME_KEY = 'mathlingo.theme';
export const LEGACY_THEME_KEY = 'theme';

export function readStoredTheme(): Theme | null {
    try {
        const v = localStorage.getItem(THEME_KEY);
        if (v === 'light' || v === 'dark') return v;
        const legacy = localStorage.getItem(LEGACY_THEME_KEY);
        if (legacy === 'light') return 'dark';
        if (legacy === 'dark') return 'light';
    } catch {
        // хранилище недоступно — тема по системной настройке
    }
    return null;
}

export function writeStoredTheme(theme: Theme): void {
    try {
        localStorage.setItem(THEME_KEY, theme);
    } catch {
        // не сохранилось — тема всё равно применена на эту сессию
    }
}

export function applyTheme(theme: Theme): void {
    document.documentElement.classList.toggle('dark', theme === 'dark');
}
