import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { expressionToTex } from './mathNotation';

describe('expressionToTex', () => {
    it('exp(−x) записывается степенью, умножение на число — без знака', () => {
        const tex = expressionToTex('2*exp(-x)')!;
        expect(tex).toContain('e^{');
        expect(tex).not.toMatch(/exp|\\cdot|\*/);
    });

    it.each(['2 - x', '2*exp(x)', '2/(1 + x^2)', 'x^2/2 - 1', 'sin(x) + cos(2*x)'])('%s разбирается и рисуется', (expr) => {
        const tex = expressionToTex(expr)!;
        expect(() => katex.renderToString(tex, { throwOnError: true })).not.toThrow();
    });

    it('неразборчивая строка возвращает null', () => {
        expect(expressionToTex('2 +* (')).toBeNull();
    });
});
