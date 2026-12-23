import { describe, expect, it } from 'vitest';
import builtin from '../../../mathlingo-backend/app/services/builtin_game_content.json';
import { slopeChoices, slopeAt, slopeMismatch, stepFrom, viewBounds, STEPS, type Point } from './slopeSteps';

describe('шаги по полю направлений', () => {
    it('ломаная: y′ = 2x из (0; 1) — сначала горизонтально, потом с наклоном 1', () => {
        const first = stepFrom([0, 1], slopeAt('2*x', [0, 1])!);
        expect(first).toEqual([0.5, 1]);
        expect(stepFrom(first, slopeAt('2*x', first)!)).toEqual([1, 1.5]);
    });

    it('варианты: верный и две типичные ошибки, все различимы', () => {
        expect(slopeChoices('2*x', [0, 1])).toEqual([{ value: 0, correct: true }, { value: 1, correct: false }, { value: 2, correct: false }]);
    });

    it('во всех заданиях игры на каждом шаге три разных варианта и ровно один верный', () => {
        const tasks: { function_expression: string; start_point: number[] }[] = [];
        (function walk(v: unknown) {
            if (Array.isArray(v)) v.forEach(walk);
            else if (v && typeof v === 'object') {
                if ('start_point' in v) tasks.push(v as (typeof tasks)[number]);
                Object.values(v).forEach(walk);
            }
        })(builtin);
        expect(tasks.length).toBeGreaterThanOrEqual(10);
        for (const task of tasks) {
            let point = task.start_point as Point;
            for (let n = 0; n < STEPS; n++) {
                const choices = slopeChoices(task.function_expression, point)!;
                expect(choices.map((c) => c.value), task.function_expression).toHaveLength(3);
                expect(new Set(choices.map((c) => c.value)).size).toBe(3);
                expect(choices.filter((c) => c.correct)).toHaveLength(1);
                point = stepFrom(point, slopeAt(task.function_expression, point)!);
                // Путь остаётся в видимом квадрате: ±2 по высоте от старта.
                expect(Math.abs(point[1] - task.start_point[1]), task.function_expression).toBeLessThanOrEqual(2);
            }
        }
    });

    it('кривую различают по наклону, а не по близости к ломаной', () => {
        // Два верных шага для y′ = 2x из (0; 1) заканчиваются в (1; 1,5) — ровно на неверной x²/2 + 1.
        const miss = slopeMismatch('2*x', 'x^2/2 + 1', [0, 1])!;
        expect([miss.x, miss.y, miss.curveSlope, miss.fieldSlope].map((v) => Math.round(v * 100) / 100)).toEqual([1, 1.5, 1, 2]);
        expect(slopeMismatch('2*x', 'x^2 + 1', [0, 1])).toBeNull();
        // e^(2x) сильнее всего расходится в x = 1, но там кривая уже за краем графика.
        const steep = slopeMismatch('2*x', 'exp(2*x)', [0, 1])!;
        expect([steep.x, steep.y, steep.curveSlope, steep.fieldSlope].map((v) => Math.round(v * 100) / 100)).toEqual([0.5, 2.72, 5.44, 1]);
    });

    it('во всех заданиях игры у верной кривой расхождения нет, а у каждой неверной — есть', () => {
        const tasks: { function_expression: string; start_point: number[]; correct_answer: string; options: string[] }[] = [];
        (function walk(v: unknown) {
            if (Array.isArray(v)) v.forEach(walk);
            else if (v && typeof v === 'object') {
                if ('start_point' in v) tasks.push(v as (typeof tasks)[number]);
                Object.values(v).forEach(walk);
            }
        })(builtin);
        for (const task of tasks) {
            for (const option of task.options) {
                const start = task.start_point as Point;
                const miss = slopeMismatch(task.function_expression, option, start);
                const name = `${task.function_expression}: ${option}`;
                if (option === task.correct_answer) expect(miss, name).toBeNull();
                else {
                    expect(miss, name).not.toBeNull();
                    const view = viewBounds(start);
                    expect(miss!.x > view.xMin && miss!.x < view.xMax && miss!.y > view.yMin && miss!.y < view.yMax, `${name} — отметка на графике`).toBe(true);
                }
            }
        }
    });

    it('наклон не определён — шага нет', () => {
        expect(slopeChoices('-x/y', [1, 0])).toBeNull();
    });
});
