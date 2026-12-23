// src/api/learningAdminApi.ts
//
// Админка учебной архитектуры (/admin/learning/*, docs/ADMIN_PANEL.md):
// реестр игр, учебные карты, группы, назначения, профили учеников, сводка.
// Сообщения сервера (message) — запасной текст; интерфейс переводит по code.
import { adminApi, unwrap } from './adminApi';
import type { GameCatalogEntry, LearnerLevel, LearningStage, MyAssignment, RouteSource } from './studentApi';

export interface Issue { code: string; message: string; stage?: string }
export interface Validation { errors: Issue[]; warnings: Issue[] }

export interface AdminGame extends GameCatalogEntry {
    status: 'published' | 'archived';
    note: string | null;
    updated_at: string | null;
    engine: 'scenario' | 'levels';
    scenario: { kind: 'custom' | 'builtin' | 'withdrawn'; scenario_id: number | null; tasks: number } | null;
    maps: { id: number; title: string; status: string }[];
    active_assignments: number;
}

export interface StageDraft {
    key: string;
    title: string;
    content: { type: 'game'; id: string };
    requires: string[];
}

export type MapStatus = 'draft' | 'published' | 'archived';

export interface MapSummary {
    id: number;
    title: string;
    description: string | null;
    level: LearnerLevel | null;
    status: MapStatus;
    is_default: boolean;
    stage_count: number;
    published_version: number;
    published_at: string | null;
    updated_at: string | null;
    created_at: string;
    has_unpublished_changes: boolean;
    draft_errors: number;
    live_problems: Issue[];
    active_assignments: number;
}

export interface MapDetail extends MapSummary {
    stages: StageDraft[];
    validation: Validation;
    versions: { version: number; title: string; published_at: string; stage_count: number }[];
    assignments: { id: number; title: string; target_type: 'user' | 'group'; target_id: number; map_version: number | null }[];
    students_started: number;
}

export interface MapPayload {
    title: string;
    description?: string | null;
    level?: LearnerLevel | null;
    stages: StageDraft[];
}

export interface GroupSummary {
    id: number;
    name: string;
    description: string | null;
    archived: boolean;
    created_at: string;
    member_count: number;
    active_assignments: number;
    map: { assignment_id: number; title: string } | null;
    warnings: Issue[];
}

export interface StudentBrief {
    id: number;
    username: string;
    email: string;
    is_active: boolean;
    level: LearnerLevel | null;
    created_at: string | null;
}

export interface AssignmentSummary {
    id: number;
    title: string;
    note: string | null;
    due_at: string | null;
    status: 'active' | 'withdrawn';
    target_type: 'user' | 'group';
    target_id: number;
    target_label: string;
    content_type: 'game' | 'map' | 'topic';
    content_id: string;
    map_version: number | null;
    created_at: string;
    withdrawn_at: string | null;
    problem: Issue | null;
    recipients: number;
    completed: number;
}

export interface GroupDetail extends GroupSummary {
    members: (StudentBrief & { assignments_done: number; assignments_total: number })[];
    assignments: AssignmentSummary[];
}

export interface AssignmentDetail extends AssignmentSummary {
    students: (StudentBrief & { progress: MyAssignment })[];
}

export interface AssignmentPayload {
    target_type: 'user' | 'group';
    target_id: number;
    content_type: 'game' | 'map';
    content_id: string;
    title?: string;
    note?: string;
    due_at?: string | null;
}

export interface StudentListItem extends StudentBrief {
    group: { id: number; name: string } | null;
    last_activity: string | null;
}

export interface StudentFilters {
    q?: string;
    group_id?: number;
    no_group?: boolean;
    status?: 'active' | 'inactive';
    level?: string;
    page?: number;
    page_size?: number;
}

export interface StudentProfile {
    student: StudentBrief & { locale: string | null };
    group: { id: number; name: string } | null;
    route: { source: RouteSource; map: { id: number; version: number; title: string } | null; warnings: Issue[]; done: number; total: number };
    games: { game_id: string; title: string; levels_completed: number; stars: number; last_at: string | null }[];
    attempts: Record<string, { total: number; correct: number }>;
    skills: { skill_id: number; name: string; level: string; confidence: number; sample_size: number; updated_at: string | null }[];
    assignments: MyAssignment[];
    recent: { kind: string; label: string; is_correct?: boolean; stars?: number; at: string | null }[];
    has_activity: boolean;
}

export interface LearningOverview {
    assignments: { active: number; recipients: number; completed: number; unavailable: AssignmentSummary[]; due_soon: AssignmentSummary[] };
    maps: { published: number; drafts: number; default: { id: number; title: string; level: LearnerLevel | null }[]; problems: MapSummary[] };
    groups: { total: number; attention: GroupSummary[] };
    students: { total: number; without_group: number };
    games: { total: number; archived: { id: string; title: string; maps: number; assignments: number }[] };
    independent_learning: { default_map: boolean; fallback: string };
}

const B = '/admin/learning';
const data = unwrap;

export const learningAdmin = {
    games: () => data<AdminGame[]>(adminApi.get(`${B}/games`)),
    setGameStatus: (id: string, status: 'published' | 'archived', note?: string | null) =>
        data(adminApi.put(`${B}/games/${encodeURIComponent(id)}/status`, { status, note: note ?? null })),

    maps: () => data<MapSummary[]>(adminApi.get(`${B}/maps`)),
    map: (id: number) => data<MapDetail>(adminApi.get(`${B}/maps/${id}`)),
    createMap: (p: MapPayload) => data<MapDetail>(adminApi.post(`${B}/maps`, p)),
    updateMap: (id: number, p: MapPayload) => data<MapDetail>(adminApi.put(`${B}/maps/${id}`, p)),
    validateMap: (stages: StageDraft[], level?: LearnerLevel | null) =>
        data<Validation>(adminApi.post(`${B}/maps/validate`, { stages, level: level ?? null })),
    publishMap: (id: number) => data<MapDetail>(adminApi.post(`${B}/maps/${id}/publish`)),
    archiveMap: (id: number) => data<MapDetail>(adminApi.post(`${B}/maps/${id}/archive`)),
    restoreMap: (id: number) => data<MapDetail>(adminApi.post(`${B}/maps/${id}/restore`)),
    setDefaultMap: (id: number, isDefault: boolean) => data<MapDetail>(adminApi.put(`${B}/maps/${id}/default`, { is_default: isDefault })),
    previewMap: (id: number, draft: boolean) =>
        data<{ stages: LearningStage[]; validation: Validation }>(adminApi.get(`${B}/maps/${id}/preview`, { params: { draft } })),

    groups: () => data<GroupSummary[]>(adminApi.get(`${B}/groups`)),
    group: (id: number) => data<GroupDetail>(adminApi.get(`${B}/groups/${id}`)),
    createGroup: (name: string, description?: string | null) => data<GroupSummary>(adminApi.post(`${B}/groups`, { name, description: description || null })),
    updateGroup: (id: number, name: string, description?: string | null) => data<GroupSummary>(adminApi.put(`${B}/groups/${id}`, { name, description: description || null })),
    archiveGroup: (id: number) => data<GroupSummary>(adminApi.post(`${B}/groups/${id}/archive`)),
    restoreGroup: (id: number) => data<GroupSummary>(adminApi.post(`${B}/groups/${id}/restore`)),
    updateMembers: (id: number, body: { add?: number[]; remove?: number[]; move?: boolean }) =>
        data<GroupDetail>(adminApi.put(`${B}/groups/${id}/members`, body)),

    assignments: (params: { status?: 'active' | 'withdrawn'; target_type?: 'user' | 'group'; target_id?: number } = {}) =>
        data<AssignmentSummary[]>(adminApi.get(`${B}/assignments`, { params })),
    assignment: (id: number) => data<AssignmentDetail>(adminApi.get(`${B}/assignments/${id}`)),
    createAssignment: (p: AssignmentPayload) => data<AssignmentSummary>(adminApi.post(`${B}/assignments`, p)),
    withdrawAssignment: (id: number) => data<AssignmentSummary>(adminApi.post(`${B}/assignments/${id}/withdraw`)),

    students: (f: StudentFilters = {}) =>
        data<{ items: StudentListItem[]; total: number; page: number; page_size: number }>(adminApi.get(`${B}/students`, { params: f })),
    student: (id: number) => data<StudentProfile>(adminApi.get(`${B}/students/${id}`)),
    setStudentGroup: (id: number, groupId: number | null) =>
        data<{ group: { id: number; name: string } | null }>(adminApi.put(`${B}/students/${id}/group`, { group_id: groupId })),

    overview: () => data<LearningOverview>(adminApi.get(`${B}/overview`)),
};

/** Текст ошибки ответа: detail строкой, detail.message, или запасной. */
export function errorText(err: unknown, fallback: string): string {
    const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
    if (typeof detail === 'string') return detail;
    if (detail && typeof detail === 'object' && 'message' in detail && typeof (detail as { message: unknown }).message === 'string') {
        return (detail as { message: string }).message;
    }
    return fallback;
}

export const errorCode = (err: unknown): string | undefined => {
    const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
    return detail && typeof detail === 'object' && 'code' in detail ? String((detail as { code: unknown }).code) : undefined;
};

// --- Измерение результата (ВКР-10) ---

export interface StudyArm {
    started: number;
    reached: number;
    ai_used: number;
    median_minutes: number | null; // null — дошедших меньше min_group
    median_days: number | null;
}

export interface StudyReport {
    min_group: number;
    topics: {
        skill_id: number;
        skill_name: string;
        without_ai: StudyArm;
        with_ai: StudyArm;
        matched_without_ai: number;
        matched_with_ai: number;
        saved_percent: number | null;
        strata: { correct: number; total: number; level: string | null; without_ai: StudyArm; with_ai: StudyArm }[];
    }[];
    excluded: { untracked: number; mixed_access: number };
    estimates: {
        skill_id: number;
        skill_name: string;
        step: 'diagnostic' | 'practice' | 'recheck';
        estimate_minutes: number;
        learners: number;
        measured_minutes: number | null;
        ratio: number | null;
    }[];
}

export const fetchStudyMetrics = async (): Promise<StudyReport> =>
    unwrap(adminApi.get('/admin/learning/study-metrics'));
