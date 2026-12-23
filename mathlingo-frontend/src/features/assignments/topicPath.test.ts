import { describe, expect, it } from 'vitest';
import type { LearningStage } from '../../api/studentApi';
import { topicPath } from './topicPath';

const stage = (key: string, status: LearningStage['status'], retry = false): LearningStage => ({
    key, title: key, status, requires: [], game: null, content: { type: 'topic', id: 7, subject_id: 2, retry },
});

describe('topicPath', () => {
    it('ведёт на экран этапа, при пересдаче — с retry', () => {
        expect(topicPath(stage('diagnostic', 'available'))).toBe('/subject/2/skill/7/diagnostic');
        expect(topicPath(stage('practice', 'available', true))).toBe('/subject/2/skill/7/practice?retry=1');
        expect(topicPath(stage('recheck', 'done'))).toBe('/subject/2/skill/7/recheck');
    });
    it('не открывает пройденную диагностику и не трогает игры', () => {
        expect(topicPath(stage('diagnostic', 'done'))).toBeNull();
        expect(topicPath({ ...stage('practice', 'available'), content: { type: 'game', id: 'number-line' } })).toBeNull();
    });
});
