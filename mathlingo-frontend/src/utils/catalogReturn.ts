// src/utils/catalogReturn.ts
//
// Возврат в каталог игр (/games) туда, откуда ушли.
//   • Обычный переход в каталог (с дашборда, из навбара) — каталог сверху.
//   • «Ко всем играм» со страницы игры — каталог с теми же фильтрами, а
//     выбранная карточка там же на экране, где была при щелчке.
//   • «Назад» браузера — то же самое (и браузер, и мы ставим одну позицию;
//     мы — ещё и после того, как каталог догрузится и выстроится).
// Снимок — в sessionStorage: живёт в вкладке, на другие вкладки не влияет.
import type { NavigateFunction } from 'react-router-dom';

export const CATALOG_PATH = '/games';
const KEY = 'mathlingo.catalogReturn';

export interface CatalogSnapshot {
    /** location.key записи истории каталога — для «Назад». */
    entryKey: string;
    scrollY: number;
    showAll: boolean;
    level: string | null;
    /** Карточка, с которой ушли в игру, и её верх относительно окна. */
    gameId: string | null;
    cardTop: number | null;
}


export function saveCatalogSnapshot(s: CatalogSnapshot): void {
    try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch { /* приватный режим — без восстановления */ }
}

export function readCatalogSnapshot(): CatalogSnapshot | null {
    try {
        const raw = sessionStorage.getItem(KEY);
        if (!raw) return null;
        const s = JSON.parse(raw) as Partial<CatalogSnapshot>;
        if (typeof s.scrollY !== 'number' || typeof s.entryKey !== 'string') return null;
        return {
            entryKey: s.entryKey, scrollY: s.scrollY, showAll: !!s.showAll,
            level: typeof s.level === 'string' ? s.level : null,
            gameId: typeof s.gameId === 'string' ? s.gameId : null,
            cardTop: typeof s.cardTop === 'number' ? s.cardTop : null,
        };
    } catch {
        return null;
    }
}

/**
 * Пришли ли «Ко всем играм» из той самой игры, карточку которой выбрали в
 * каталоге. Из игры, открытой с дашборда или по ссылке, — каталог сверху:
 * чужая старая позиция только сбила бы с толку.
 */
export function isReturnFromGame(state: unknown, snap: CatalogSnapshot | null): boolean {
    if (!snap?.gameId || !state || typeof state !== 'object') return false;
    const from = (state as { catalogReturnFrom?: unknown }).catalogReturnFrom;
    if (typeof from !== 'string') return false;
    const gamePath = `${CATALOG_PATH}/${snap.gameId}`;
    return from === gamePath || from.startsWith(`${gamePath}/`);
}

/** Состояние перехода из каталога в игру: только такой вход возвращает к карточке. */
export const FROM_CATALOG_STATE = { fromCatalog: true } as const;

/**
 * Вход на страницу игры. Не из каталога (прямой адрес, дашборд, задание) —
 * карточку из старого снимка забываем: «Ко всем играм» откроет каталог
 * сверху, даже если это та же игра, что когда-то выбирали в каталоге.
 * Фильтры и позиция для «Назад» на запись каталога остаются.
 */
export function noteGameEntry(state: unknown): void {
    const fromCatalog = !!state && typeof state === 'object' && (state as { fromCatalog?: unknown }).fromCatalog === true;
    if (fromCatalog) return;
    const snap = readCatalogSnapshot();
    if (snap?.gameId) saveCatalogSnapshot({ ...snap, gameId: null, cardTop: null });
}

/** Кнопка «Ко всем играм» на странице игры. */
export function goToCatalog(navigate: NavigateFunction): void {
    navigate(CATALOG_PATH, { state: { catalogReturnFrom: window.location.pathname } });
}
