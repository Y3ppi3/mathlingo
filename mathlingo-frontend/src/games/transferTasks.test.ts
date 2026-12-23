import { describe, expect, it } from 'vitest';
import builtin from '../../../mathlingo-backend/app/services/builtin_game_content.json';
import { TRANSFER_TASKS } from './transferTasks';

describe('задача после игры', () => {
    it('предел: обе ветви h подходят к значению из ключа', () => {
        const task = TRANSFER_TASKS['limits-approach'];
        const left = 2 - 1e-9 + 4;
        const right = 10 - 2 * (2 + 1e-9);
        expect(left).toBeCloseTo(6, 6);
        expect(right).toBeCloseTo(6, 6);
        expect(task.options[task.correct]).toBe('предел равен 6');
    });

    it('ряд: сумма пересчитывается и совпадает с ключом', () => {
        const task = TRANSFER_TASKS['series-filling'];
        let sum = 0;
        for (let n = 1; n <= 200_000; n++) sum += 1 / ((n + 3) * (n + 4));
        expect(sum).toBeCloseTo(1 / 4, 4);
        expect(task.options[task.correct]).toBe('сходится, сумма 1/4');
    });

    it('примеры новые: таких выражений нет в раундах игр', () => {
        const used = JSON.stringify(builtin).replace(/\s/g, '');
        expect(used).not.toContain('(n+3)*(n+4)');
        expect(used).not.toContain('10-2*x');
    });
});
