// src/utils/mathEngine.test.ts
//
// Экземпляр mathjs собран вручную из зависимостей, поэтому «функция просто
// отсутствует» — реальный способ сломаться, и ломается он в рантайме, а не на
// компиляции. Тест закрывает ровно то, что вызывают игры.
import { describe, it, expect } from 'vitest';
import { math } from './mathEngine';

describe('урезанный mathjs', () => {
    it('evaluate со скоупом — как в «Приближении к пределу» и «Поле направлений»', () => {
        expect(math.evaluate('x^2 + 1', { x: 3 })).toBe(10);
        expect(math.evaluate('sin(0) + cos(0)')).toBe(1);
        expect(math.evaluate('(x - y) / 2', { x: 7, y: 1 })).toBe(3);
    });

    it('evaluate с индексом ряда — как в «Заполнении ряда»', () => {
        expect(math.evaluate('1 / n^2', { n: 4 })).toBeCloseTo(0.0625, 10);
        expect(math.evaluate('(-1)^n / n', { n: 2 })).toBeCloseTo(0.5, 10);
    });

    it('parser хранит состояние между вычислениями — как в MathLab', () => {
        const parser = math.parser();
        parser.set('x', 2);
        expect(parser.evaluate('x * 5')).toBe(10);
        parser.set('x', 3);
        expect(parser.evaluate('x * 5')).toBe(15);
    });

    it('derivative считает производную — как в MathLab', () => {
        expect(math.derivative('x^2', 'x').toString()).toBe('2 * x');
        expect(math.derivative('sin(x)', 'x').toString()).toBe('cos(x)');
    });

    it('ошибочное выражение бросает, а не возвращает мусор', () => {
        // Игры ловят это в try/catch и показывают подсказку вместо графика.
        expect(() => math.evaluate('2 +* 3')).toThrow();
        expect(() => math.evaluate('неизвестнаяФункция(2)')).toThrow();
    });
});
