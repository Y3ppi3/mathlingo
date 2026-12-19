// D5: .dark = тёмная тема; старое значение «theme» (инвертированное) читается
// однократно с переворотом и не изменяется.
import { afterEach, describe, expect, it } from 'vitest';
import { applyTheme, readStoredTheme, writeStoredTheme } from './themeStorage';

afterEach(() => {
    localStorage.removeItem('mathlingo.theme');
    localStorage.removeItem('theme');
    document.documentElement.classList.remove('dark');
});

describe('themeStorage', () => {
    it('старое «light» означало тёмный вид — сохраняем то, что пользователь видел', () => {
        localStorage.setItem('theme', 'light');
        expect(readStoredTheme()).toBe('dark');
        localStorage.setItem('theme', 'dark');
        expect(readStoredTheme()).toBe('light');
    });

    it('новый ключ важнее старого, старый не перезаписывается', () => {
        localStorage.setItem('theme', 'light');
        writeStoredTheme('light');
        expect(readStoredTheme()).toBe('light');
        expect(localStorage.getItem('theme')).toBe('light');
    });

    it('тёмная тема ставит .dark, светлая — снимает', () => {
        applyTheme('dark');
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        applyTheme('light');
        expect(document.documentElement.classList.contains('dark')).toBe(false);
    });

    it('без сохранённого значения — null (решает системная настройка)', () => {
        expect(readStoredTheme()).toBeNull();
    });
});
