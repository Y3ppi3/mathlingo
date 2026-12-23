import { describe, expect, it } from 'vitest';
import { lessonPath, planDate } from './lessonPath';
import { localToday } from '../../api/onboardingApi';

const next = { skill_id: 7, subject_id: 2, name: 'Ряды', kind: 'recheck' as const, skip_practice: false };

describe('занятие из плана', () => {
    it('ведёт на экран набора и помечает пропуск практики', () => {
        expect(lessonPath(next)).toBe('/subject/2/skill/7/recheck');
        expect(lessonPath({ ...next, skip_practice: true })).toBe('/subject/2/skill/7/recheck?skip=practice');
    });

    it('даты плана не сдвигаются часовым поясом', () => {
        expect(planDate('2027-03-01', 'ru')).toContain('1 марта');
        expect(localToday(new Date(2027, 2, 1, 0, 30))).toBe('2027-03-01');
    });
});
