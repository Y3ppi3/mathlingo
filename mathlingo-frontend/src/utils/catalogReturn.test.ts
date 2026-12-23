// Возврат в каталог: к карточке — только из игры, в которую вошли из каталога.
import { beforeEach, describe, expect, it } from 'vitest';
import {
    FROM_CATALOG_STATE, isReturnFromGame, noteGameEntry, readCatalogSnapshot, saveCatalogSnapshot,
} from './catalogReturn';

const SNAP = { entryKey: 'k1', scrollY: 900, showAll: true, level: 'school', gameId: 'rain_bracket', cardTop: 320 };
const back = (from: string) => ({ catalogReturnFrom: from });

beforeEach(() => sessionStorage.clear());

describe('catalogReturn', () => {
    it('«Ко всем играм» из выбранной игры (и её подстраниц) — к карточке; из другой — нет', () => {
        expect(isReturnFromGame(back('/games/rain_bracket'), SNAP)).toBe(true);
        expect(isReturnFromGame(back('/games/rain_bracket/x'), SNAP)).toBe(true);
        expect(isReturnFromGame(back('/games/rain_bracket_2'), SNAP)).toBe(false);
        expect(isReturnFromGame(back('/games/gauss_jordan'), SNAP)).toBe(false);
        expect(isReturnFromGame(null, SNAP)).toBe(false);
        expect(isReturnFromGame(back('/games/rain_bracket'), null)).toBe(false);
    });

    it('вход в игру из каталога снимок не трогает', () => {
        saveCatalogSnapshot(SNAP);
        noteGameEntry(FROM_CATALOG_STATE);
        expect(readCatalogSnapshot()).toEqual(SNAP);
    });

    it('вход в ту же игру не из каталога забывает карточку, но не фильтры и позицию для «Назад»', () => {
        saveCatalogSnapshot(SNAP);
        noteGameEntry(null);
        const snap = readCatalogSnapshot();
        expect(snap).toEqual({ ...SNAP, gameId: null, cardTop: null });
        expect(isReturnFromGame(back('/games/rain_bracket'), snap)).toBe(false);
    });

    it('битый снимок не ломает каталог', () => {
        sessionStorage.setItem('mathlingo.catalogReturn', '{oops');
        expect(readCatalogSnapshot()).toBeNull();
    });
});
