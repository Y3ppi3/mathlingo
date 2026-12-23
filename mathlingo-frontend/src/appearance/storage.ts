// src/appearance/storage.ts — где лежат настройки оформления на устройстве.
//
//  mathlingo.appearance        — «активные» настройки: их читает public/theme-init.js
//                                до первой отрисовки (гостя или вошедшего аккаунта);
//  mathlingo.appearance.guest  — выбор гостя; настройки аккаунта сюда НЕ пишутся,
//                                поэтому после выхода чужие настройки не остаются;
//  mathlingo.theme             — прежний ключ светлой/тёмной темы (D5): читается, если
//                                нового ключа нет; записывается только выбором гостя
//                                (совместимость со старыми вкладками и e2e presetStorage);
//  mathlingo.appearance.owner  — чьи настройки в активном ключе: после выхода
//                                (в т.ч. с перезагрузкой) чужие заменяются гостевыми;
//  theme                       — самый старый ключ с перевёрнутым смыслом: читается
//                                однократно и переворачивается (логика D5 сохранена).
// Персональных данных здесь нет. localStorage.clear() не вызывается никогда.
import { DEFAULT_APPEARANCE, normalize, type Appearance } from './registry';

export const ACTIVE_KEY = 'mathlingo.appearance';
export const GUEST_KEY = 'mathlingo.appearance.guest';
export const THEME_KEY = 'mathlingo.theme';
export const LEGACY_THEME_KEY = 'theme';
/** Чьи настройки сейчас в ACTIVE_KEY: 'guest' или 'account' (без id и данных профиля). */
export const OWNER_KEY = 'mathlingo.appearance.owner';

const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* хранилище недоступно */ } };

function parse(raw: string | null): Appearance | null {
    if (!raw) return null;
    try { return normalize(JSON.parse(raw)); } catch { return null; }
}

/** Схема из прежних ключей: перенос для тех, кто выбирал тему до этой версии. */
export function legacyScheme(): 'light' | 'dark' | null {
    const v = read(THEME_KEY);
    if (v === 'light' || v === 'dark') return v;
    const old = read(LEGACY_THEME_KEY);
    if (old === 'light') return 'dark';
    if (old === 'dark') return 'light';
    return null;
}

/** Что применить до ответа сервера. Стиль при переносе — всегда Classic. */
export function readActive(): Appearance {
    const saved = parse(read(ACTIVE_KEY));
    if (saved) return saved;
    const scheme = legacyScheme();
    return scheme ? { ...DEFAULT_APPEARANCE, scheme } : { ...DEFAULT_APPEARANCE };
}

export function readGuest(): Appearance {
    return parse(read(GUEST_KEY)) ?? (() => {
        const scheme = legacyScheme();
        return scheme ? { ...DEFAULT_APPEARANCE, scheme } : { ...DEFAULT_APPEARANCE };
    })();
}

export function readOwner(): string { return read(OWNER_KEY) ?? 'guest'; }

export function writeActive(a: Appearance, owner?: string): void {
    write(ACTIVE_KEY, JSON.stringify(a));
    if (owner) write(OWNER_KEY, owner);
}

export function writeGuest(a: Appearance): void {
    write(GUEST_KEY, JSON.stringify(a));
    // Прежний ключ — только для выбора гостя: схема аккаунта не должна
    // попасть в гостевые настройки через перенос старого ключа.
    if (a.scheme !== 'system') write(THEME_KEY, a.scheme); else { try { localStorage.removeItem(THEME_KEY); } catch { /* недоступно */ } }
}
