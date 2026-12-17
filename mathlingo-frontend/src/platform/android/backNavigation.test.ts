import { describe, expect, it } from 'vitest';
import { decideBack, isExercisePath, type BackInput } from './backNavigation';

const input = (over: Partial<BackInput>): BackInput => ({
    path: '/profile', canGoBack: true, overlayOpen: false, authenticated: true, armed: null, ...over,
});

describe('кнопка «Назад» на Android', () => {
    it('открытое модальное окно закрывается, экран не покидается', () => {
        expect(decideBack(input({ overlayOpen: true }))).toEqual({ kind: 'close-overlay' });
        expect(decideBack(input({ overlayOpen: true, path: '/dashboard' }))).toEqual({ kind: 'close-overlay' });
    });

    it('с корневого экрана — выход только по второму нажатию', () => {
        expect(decideBack(input({ path: '/dashboard' }))).toEqual({ kind: 'arm', reason: 'exit' });
        expect(decideBack(input({ path: '/dashboard', armed: 'exit' }))).toEqual({ kind: 'exit' });
        expect(decideBack(input({ path: '/', authenticated: false }))).toEqual({ kind: 'arm', reason: 'exit' });
    });

    it('с дашборда назад не ходим даже при наличии истории — нет петли через /login', () => {
        expect(decideBack(input({ path: '/dashboard', canGoBack: true })).kind).not.toBe('history-back');
    });

    it('из упражнения — только по второму нажатию, затем шаг назад', () => {
        const path = '/subject/3/task-group/12';
        expect(decideBack(input({ path }))).toEqual({ kind: 'arm', reason: 'leave' });
        expect(decideBack(input({ path, armed: 'leave' }))).toEqual({ kind: 'history-back' });
        // «Взведённый» выход из приложения не подтверждает уход из упражнения.
        expect(decideBack(input({ path, armed: 'exit' }))).toEqual({ kind: 'arm', reason: 'leave' });
    });

    it('обычный экран — шаг назад; без истории — на корневой экран', () => {
        expect(decideBack(input({ path: '/profile/settings' }))).toEqual({ kind: 'history-back' });
        expect(decideBack(input({ path: '/profile/settings', canGoBack: false }))).toEqual({ kind: 'navigate', to: '/dashboard' });
        expect(decideBack(input({ path: '/login', canGoBack: false, authenticated: false }))).toEqual({ kind: 'navigate', to: '/' });
    });

    it('упражнения и игры распознаются, списки и таблицы лидеров — нет', () => {
        for (const p of ['/subject/1/skill/2/diagnostic', '/subject/1/game/7', '/subject/1/games/balance', '/exam/train', '/games/quiz/speed', '/games/42']) {
            expect(isExercisePath(p)).toBe(true);
        }
        for (const p of ['/games', '/games/leaderboard', '/subject/1/map', '/subject/1/games', '/exam', '/dashboard']) {
            expect(isExercisePath(p)).toBe(false);
        }
    });
});
