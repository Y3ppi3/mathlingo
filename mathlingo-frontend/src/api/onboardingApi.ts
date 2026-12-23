// Онбординг и учебный план ученика (docs/ONBOARDING.md).
import { api } from './studentApi';

export const MOTIVES = ['exam', 'semester', 'topic', 'gaps', 'interest'] as const;
export const LEVELS = ['beginner', 'intermediate', 'confident'] as const;
export const DAILY_MINUTES = [10, 20, 30, 45] as const;
export type Motive = (typeof MOTIVES)[number];
export type Level = (typeof LEVELS)[number];
export type LessonKind = 'practice' | 'recheck';

export interface Profile {
    motive: Motive;
    subject_id: number | null;
    skill_ids: number[];
    result: 'practice' | 'check' | null;
    level: Level;
    daily_minutes: number;
    deadline: string | null;
}
export interface CatalogSubject { subject_id: number; name: string; skills: { skill_id: number; name: string }[] }
export interface Lesson {
    skill_id: number; subject_id: number; name: string; kind: LessonKind; tasks: number; minutes: number;
    retry: boolean;
}
export interface Plan {
    next: { skill_id: number; subject_id: number; name: string; kind: LessonKind; skip_practice: boolean; retry: boolean } | null;
    week: { date: string; minutes: number; lessons: Lesson[] }[];
    week_minutes: number;
    today_minutes: number;
    /** Дневная норма выполнена: по плану следующее занятие в next_date. */
    today_done: boolean;
    next_date: string | null;
    total_minutes: number;
    finish_date: string | null;
    conflict: { deadline: string; minutes_needed: number } | null;
    deadline_passed: boolean;
    later: string[];
    skills: {
        skill_id: number; name: string; status: 'planned' | 'passed' | 'not_passed' | 'practised';
        correct: number; total: number; practice_skipped: boolean; review: string[];
        /** Результат несданной проверки, пока тема не закрыта. */
        check: { correct: number; total: number } | null;
    }[];
}
export interface Onboarding {
    eligible: boolean;
    catalog: CatalogSubject[];
    profile: Profile | null;
    pending: { skill_id: number; subject_id: number; name: string }[];
    plan: Plan | null;
    assignment: { id: number; title: string; due_at: string | null } | null;
}

/** Сегодняшняя дата по часам ученика, YYYY-MM-DD. */
export function localToday(now = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** День ученика: дата и смещение часов от UTC в минутах. */
const day = () => ({ today: localToday(), utc_offset: -new Date().getTimezoneOffset() });

export const fetchOnboarding = () =>
    api.get<Onboarding>('/api/onboarding', { params: day() }).then((r) => r.data);
export const saveProfile = (profile: Profile) =>
    api.put<Onboarding>('/api/onboarding', profile, { params: day() }).then((r) => r.data);
