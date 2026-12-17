import { describe, expect, it } from 'vitest';
import { answer, explanationFor, FULL_POINTS, HINT_POINTS, hintFor, initialAttempt, optionLook } from './practiceAttempt';

describe('политика ответа в тренировочных играх', () => {
    it('верно с первой попытки — полный балл и рост серии', () => {
        const step = answer(initialAttempt(), '4', '4');
        expect(step.points).toBe(FULL_POINTS);
        expect(step.streak).toBe('grow');
        expect(step.state.phase).toBe('resolved');
        expect(step.state.outcome).toBe('first_try');
    });

    it('первая ошибка не раскрывает ответ: подсказка и вторая попытка', () => {
        const step = answer(initialAttempt(), '2', '4');
        expect(step.state.phase).toBe('hinted');
        expect(step.points).toBe(0);
        expect(step.streak).toBe('keep');
        // Правильный вариант не подсвечен, отвергнутый — погашен.
        expect(optionLook(step.state, '4', '4')).toBe('idle');
        expect(optionLook(step.state, '2', '4')).toBe('rejected');
    });

    it('верно после подсказки — половина балла, серия не растёт', () => {
        const s1 = answer(initialAttempt(), '2', '4');
        const s2 = answer(s1.state, '4', '4');
        expect(s2.points).toBe(HINT_POINTS);
        expect(s2.streak).toBe('keep');
        expect(s2.state.outcome).toBe('after_hint');
        expect(optionLook(s2.state, '4', '4')).toBe('correct');
    });

    it('вторая ошибка — разбор с правильным ответом и сброс серии', () => {
        const s1 = answer(initialAttempt(), '2', '4');
        const s2 = answer(s1.state, '0', '4');
        expect(s2.points).toBe(0);
        expect(s2.streak).toBe('reset');
        expect(s2.state.outcome).toBe('revealed');
        expect(optionLook(s2.state, '4', '4')).toBe('correct');
        expect(optionLook(s2.state, '0', '4')).toBe('rejected');
        expect(optionLook(s2.state, '∞', '4')).toBe('muted');
    });

    it('повторное нажатие отвергнутого варианта и ответы после разбора ничего не меняют', () => {
        const s1 = answer(initialAttempt(), '2', '4');
        expect(answer(s1.state, '2', '4').state).toBe(s1.state);
        const done = answer(initialAttempt(), '4', '4').state;
        expect(answer(done, '2', '4')).toEqual({ state: done, points: 0, streak: 'keep' });
    });

    it('подсказка — первая из задачи, объяснение — последняя; без подсказок — общая фраза', () => {
        expect(hintFor(['a', 'b'], 'общая')).toBe('a');
        expect(hintFor([], 'общая')).toBe('общая');
        expect(explanationFor(['a', 'b'])).toBe('b');
        expect(explanationFor([])).toBeNull();
    });
});

describe('«Наполнение»: значение ответа для масштаба сосуда', () => {
    it('константы и дроби считаются, словесный ответ — null', async () => {
        const { seriesAnswerValue } = await import('./seriesAnswer');
        expect(seriesAnswerValue('π²/6')).toBeCloseTo(Math.PI ** 2 / 6, 10);
        expect(seriesAnswerValue('ln 2')).toBeCloseTo(Math.LN2, 10);
        expect(seriesAnswerValue('0.5')).toBe(0.5);
        expect(seriesAnswerValue('−0.5')).toBe(-0.5);
        expect(seriesAnswerValue('расходится')).toBeNull();
    });
});
