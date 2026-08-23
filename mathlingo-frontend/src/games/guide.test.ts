// src/games/guide.test.ts
import { describe, it, expect } from 'vitest';
import { GAME_GUIDE, guideOf, type GameGuide } from './guide';

const entries = Object.entries(GAME_GUIDE) as [string, GameGuide][];

describe('гид по играм', () => {
    it('покрывает все игры каталога', () => {
        // Тип Record<GameId, …> уже требует полноты на компиляции; здесь
        // страхуемся от того, что тип однажды ослабят до string.
        expect(entries.length).toBe(25);
    });

    it.each(entries)('%s: понятие названо и не пустое', (_id, guide) => {
        expect(guide.concept.trim().length).toBeGreaterThan(3);
        expect(guide.concept.trim()).toBe(guide.concept);
    });

    it.each(entries)('%s: мост от метафоры к математике — законченная мысль', (_id, guide) => {
        expect(guide.bridge.length).toBeGreaterThan(40);
        expect(guide.bridge.trim().endsWith('.')).toBe(true);
    });

    it.each(entries)('%s: проводка — от двух до четырёх шагов', (_id, guide) => {
        expect(guide.firstMove.length).toBeGreaterThanOrEqual(2);
        expect(guide.firstMove.length).toBeLessThanOrEqual(4);
        for (const step of guide.firstMove) {
            expect(step.trim().length).toBeGreaterThan(10);
            expect(step.trim().endsWith('.')).toBe(true);
        }
    });

    it.each(entries)('%s: шаги не повторяют друг друга', (_id, guide) => {
        expect(new Set(guide.firstMove).size).toBe(guide.firstMove.length);
    });

    it('на незнакомый id отдаёт undefined, а не падает', () => {
        expect(guideOf('такой-игры-нет')).toBeUndefined();
    });

    it('понятия различаются: одинаковая подпись у двух игр — признак копипасты', () => {
        // Исключение осознанное: у «Стрелки Судьбы» два режима, но id один,
        // так что дублей внутри карты быть не должно вовсе.
        const concepts = entries.map(([, g]) => g.concept);
        expect(new Set(concepts).size).toBe(concepts.length);
    });

    it('в тексте нет служебных заглушек', () => {
        for (const [id, g] of entries) {
            const all = [g.concept, g.bridge, ...g.firstMove].join(' ');
            expect(all, id).not.toMatch(/TODO|FIXME|\bXXX\b|Lorem/i);
        }
    });
});
