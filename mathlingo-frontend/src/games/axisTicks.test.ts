import { describe, expect, it } from 'vitest';
import { formatTick, spanOf, ticksAround } from './axisTicks';

/** Деления, как их ставит график: пять равных по диапазону. */
const ticks = (lo: number, hi: number) => [0, 1, 2, 3, 4].map((i) => lo + ((hi - lo) * i) / 4);

describe('ticksAround', () => {
    it('ставит деление ровно в точку подхода и симметрично по сторонам', () => {
        expect(ticksAround([-0.15, -0.01, 0.01, 0.15], 0)).toEqual([-0.15, -0.075, 0, 0.075, 0.15]);
    });

    it('точка вне данных — деления выбирает график', () => {
        expect(ticksAround([1, 2], 0)).toBeUndefined();
        expect(ticksAround([], 0)).toBeUndefined();
    });
});

describe('formatTick', () => {
    it('обрезает двоичный хвост и не пишет «-0»', () => {
        expect(formatTick(-0.4032046831162817, 0.8)).toBe('-0.4');
        expect(formatTick(-1e-12, 6)).toBe('0');
        expect(formatTick(2, 6)).toBe('2');
        expect(formatTick(101, 100)).toBe('101');
    });

    it('при любом приближении соседние деления различимы и коротки', () => {
        // Все шаги сближения игры: span = max(0.05, 3 / 1.35^step) в обе стороны от точки.
        for (let step = 0; step <= 24; step++) {
            const half = Math.max(0.05, 3 / 1.35 ** step);
            for (const target of [0, 2, -3]) {
                const list = ticks(target - half, target + half);
                const labels = list.map((v) => formatTick(v, spanOf(list)));
                expect(new Set(labels).size).toBe(5);
                expect(Math.max(...labels.map((l) => l.length))).toBeLessThanOrEqual(7);
            }
        }
    });

    it('узкий диапазон значений по вертикали тоже различим', () => {
        const list = ticks(3.999, 4.001);
        expect(new Set(list.map((v) => formatTick(v, spanOf(list)))).size).toBe(5);
    });
});
