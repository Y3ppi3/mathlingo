import { describe, expect, it } from 'vitest';
import type { ExamHint } from '../../api/studentApi';
import { OFFER_COOLDOWN_MS, hintReducer, initialHintState, nextLevel } from './hintSession';

const hint = (level: number): ExamHint => ({
    task_id: 1, level, max_level: 4, category: 'arithmetic', key: `arithmetic.l${level}_generic`,
    params: {}, animation: 'thinking', has_more: level < 4,
});

const wrong = (now = 0, proactive = true) => ({ type: 'answered' as const, correct: false, proactive, now });

describe('hintReducer', () => {
    it('уровни идут по порядку и заканчиваются на max_level', () => {
        let s = initialHintState('1:1');
        expect(nextLevel(s)).toBe(1);
        for (const l of [1, 2, 3, 4]) {
            s = hintReducer(hintReducer(s, { type: 'request' }), { type: 'received', hint: hint(l) });
        }
        expect(s.hints.map((h) => h.level)).toEqual([1, 2, 3, 4]);
        expect(nextLevel(s)).toBeNull();
    });

    it('повторный ответ того же уровня не дублирует подсказку', () => {
        let s = hintReducer(initialHintState('1:1'), { type: 'received', hint: hint(1) });
        s = hintReducer(s, { type: 'received', hint: hint(1) });
        expect(s.hints).toHaveLength(1);
    });

    it('предложение подсказки — только после второго неверного ответа и один раз на задание', () => {
        let s = hintReducer(initialHintState('1:1'), wrong(0));
        expect(s.offerVisible).toBe(false);
        expect(s.reaction).toBe('incorrect1');
        s = hintReducer(s, wrong(1));
        expect(s.offerVisible).toBe(true);
        s = hintReducer(s, { type: 'dismissOffer' });
        s = hintReducer(s, wrong(OFFER_COOLDOWN_MS * 10));
        expect(s.offerVisible).toBe(false);
        expect(s.reaction).toBe('incorrect3');
    });

    it('проактивные предложения можно отключить', () => {
        let s = hintReducer(initialHintState('1:1'), wrong(0, false));
        s = hintReducer(s, wrong(1, false));
        expect(s.offerVisible).toBe(false);
    });

    it('частота предложений ограничена и между заданиями', () => {
        let s = hintReducer(hintReducer(initialHintState('1:1'), wrong(0)), wrong(1000));
        expect(s.offerVisible).toBe(true);
        s = hintReducer(s, { type: 'reset', scope: '1:2' });
        s = hintReducer(hintReducer(s, wrong(2000)), wrong(3000));
        expect(s.offerVisible).toBe(false);
        s = hintReducer(s, { type: 'reset', scope: '1:3' });
        s = hintReducer(hintReducer(s, wrong(1000 + OFFER_COOLDOWN_MS)), wrong(2000 + OFFER_COOLDOWN_MS));
        expect(s.offerVisible).toBe(true);
    });

    it('нет предложения, когда подсказки кончились', () => {
        let s = initialHintState('1:1');
        for (const l of [1, 2, 3, 4]) s = hintReducer(s, { type: 'received', hint: hint(l) });
        s = hintReducer(hintReducer(s, wrong(0)), wrong(1));
        expect(s.offerVisible).toBe(false);
    });

    it('смена задания сбрасывает подсказки и счётчик ошибок', () => {
        let s = hintReducer(hintReducer(initialHintState('1:1'), { type: 'received', hint: hint(1) }), wrong(0));
        s = hintReducer(s, { type: 'reset', scope: '1:2' });
        expect(s.hints).toEqual([]);
        expect(s.wrongAttempts).toBe(0);
        expect(s.scope).toBe('1:2');
    });

    it('верный ответ: реакция зависит от того, были ли подсказки, штрафа нет', () => {
        expect(hintReducer(initialHintState('1:1'), { type: 'answered', correct: true, proactive: true, now: 0 }).reaction).toBe('correct');
        const s = hintReducer(initialHintState('1:1'), { type: 'received', hint: hint(1) });
        const done = hintReducer(s, { type: 'answered', correct: true, proactive: true, now: 0 });
        expect(done.reaction).toBe('correctAfterHints');
        expect(done.solved).toBe(true);
    });

    it('429 и прочие ошибки различаются', () => {
        const s = hintReducer(initialHintState('1:1'), { type: 'request' });
        expect(hintReducer(s, { type: 'failed', rateLimited: true }).error).toBe('rateLimited');
        expect(hintReducer(s, { type: 'failed', rateLimited: false }).error).toBe('failed');
    });
});

describe('hintReducer: отмена ожидания', () => {
    it('cancelled снимает загрузку без ошибки', () => {
        const s = hintReducer(initialHintState('1:1'), { type: 'request' });
        const c = hintReducer(s, { type: 'cancelled' });
        expect(c.loading).toBe(false);
        expect(c.error).toBeNull();
    });
});
