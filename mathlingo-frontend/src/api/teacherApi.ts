// Роли, кабинеты преподавателя и вуза, приглашения (docs/ROLES.md).
import { api } from './studentApi';

export type AccountRole = 'student' | 'teacher' | 'university';

export type ContentType = 'game' | 'map' | 'topic';
export type StudentState = 'not_started' | 'in_progress' | 'failed' | 'completed' | 'unavailable';

export interface GroupBrief {
    id: number; name: string; description: string | null; archived: boolean;
    member_count: number; active_assignments: number;
}
export interface GroupDetail extends Omit<GroupBrief, 'active_assignments'> {
    members: { id: number; username: string; assignments_done: number; assignments_total: number }[];
    assignments: {
        id: number; title: string; content_type: ContentType; due_at: string | null;
        recipients: number; completed: number; problem: { code: string; message: string } | null; own: boolean;
        /** Выдано отдельным ученикам, а не всей группе. */
        personal?: boolean;
        /** Только в кабинете преподавателя: вуз учеников не видит. */
        students?: { id: number; username: string; state: StudentState; completed_at: string | null }[];
    }[];
    invites: { id: number; created_at: string; expires_at: string }[];
    roster: RosterRow[];
    email_available: boolean;
}
export interface RosterRow {
    id: number; email: string; name: string | null; username: string | null;
    status: 'joined' | 'left' | 'invited' | 'pending' | 'failed' | 'not_sent';
}
export interface PersonalLink { email: string; name: string | null; code: string }
export interface ImportResult {
    group: GroupDetail; added: number; known: number; links: PersonalLink[];
    errors: { line: number; reason: 'no_email' | 'bad_email' | 'duplicate' }[];
}
export interface Invitation { id: number; group: string; teacher: string; state: 'can_join' | 'in_other_group' }
export type GroupAssignment = GroupDetail['assignments'][number];
/** Группа глазами вуза: без списка учеников. */
export interface OrganizationGroup extends GroupBrief { teacher: string; assignments: GroupAssignment[] }
export interface MyGroup { name: string; teacher: string | null; can_leave: boolean }
export interface CatalogItem { content_type: ContentType; content_id: string; title: string; section?: string }
export interface InvitePreview {
    group: string; teacher: string; state: 'can_join' | 'already_member' | 'in_other_group' | 'not_student';
}
export interface OrganizationGroups {
    organization: { id: number; name: string } | null;
    teachers: { id: number; username: string; groups: GroupBrief[] }[];
}

const group = (id: number) => `/api/teacher/groups/${id}`;
const data = <T>(p: Promise<{ data: T }>) => p.then((r) => r.data);

export const fetchRole = () => data<{ role: AccountRole }>(api.get('/api/account/role'));
export const fetchGroups = () => data<GroupBrief[]>(api.get('/api/teacher/groups'));
export const createGroup = (name: string) => data<GroupDetail>(api.post('/api/teacher/groups', { name }));
export const fetchGroup = (id: number) => data<GroupDetail>(api.get(group(id)));
export const setArchived = (id: number, archived: boolean) =>
    data<GroupDetail>(api.post(`${group(id)}/${archived ? 'archive' : 'restore'}`));
export const removeMember = (id: number, userId: number) => data<GroupDetail>(api.delete(`${group(id)}/members/${userId}`));
export const createInvite = (id: number) => data<{ id: number; code: string; expires_at: string }>(api.post(`${group(id)}/invites`));
export const revokeInvite = (id: number, inviteId: number) => data<GroupDetail>(api.delete(`${group(id)}/invites/${inviteId}`));
export const fetchCatalog = () => data<CatalogItem[]>(api.get('/api/teacher/catalog'));
/** studentIds — тема отдельным ученикам; null — всей группе. */
export const assign = (id: number, item: CatalogItem, dueAt: string | null, studentIds: number[] | null = null) =>
    data<GroupDetail>(api.post(`${group(id)}/assignments`, {
        content_type: item.content_type, content_id: item.content_id, due_at: dueAt,
        ...(studentIds && { student_ids: studentIds }),
    }));
export const withdraw = (id: number, assignmentId: number) =>
    data<GroupDetail>(api.post(`${group(id)}/assignments/${assignmentId}/withdraw`));
export const fetchOrganizationGroups = () => data<OrganizationGroups>(api.get('/api/university/groups'));
export const emailInvites = (id: number, emails: string[]) =>
    data<{ sent: string[]; failed: string[]; group: GroupDetail }>(api.post(`${group(id)}/invites/email`, { emails }));

export const importGroup = (name: string, content: string) =>
    data<ImportResult>(api.post('/api/teacher/groups/import', { name, content }));
export const addToList = (id: number, content: string) => data<ImportResult>(api.post(`${group(id)}/roster`, { content }));
export const sendList = (id: number, ids?: number[]) => data<GroupDetail>(api.post(`${group(id)}/roster/send`, { ids: ids ?? null }));
export const personalLink = (id: number, rowId: number) => data<PersonalLink>(api.post(`${group(id)}/roster/${rowId}/link`));
export const removeFromList = (id: number, rowId: number) => data<GroupDetail>(api.delete(`${group(id)}/roster/${rowId}`));
export const fetchInvitations = () => data<{ invitations: Invitation[] }>(api.get('/api/account/invitations'));
export const answerInvitation = (id: number, accept: boolean) =>
    data<{ invitations: Invitation[] }>(api.post(`/api/account/invitations/${id}/${accept ? 'accept' : 'decline'}`));

export interface SubscriptionItem {
    id: number; status: 'requested' | 'active' | 'cancelled'; seats: number; months: number;
    starts_on: string | null; ends_on: string | null; requested_at: string; expired: boolean;
}
export interface UniversityAccount {
    organization: string; seats: number | null; until: string | null; seats_used: number;
    teachers: { id: number; username: string }[];
    invites: { id: number; email: string; expires_at: string }[];
    history: SubscriptionItem[];
    email_available: boolean;
}
export interface TeacherAccess {
    source: 'personal' | 'organization' | null; organization: string | null; until: string | null;
    /** Есть только при включённых тарифах: без доступа новое заводить нельзя. */
    required?: boolean;
}
export interface TeacherInvitePreview {
    organization: string;
    state: 'can_join' | 'needs_consent' | 'already_member' | 'other_organization' | 'wrong_email'
        | 'not_eligible' | 'in_group' | 'no_subscription' | 'no_seats' | 'used';
}

const SUB = '/api/university/subscription';
export const fetchUniversityAccount = () => data<UniversityAccount>(api.get(SUB));
export const requestSubscription = (seats: number, months: number) =>
    data<UniversityAccount>(api.post(`${SUB}/request`, { seats, months }));
export const withdrawSubscriptionRequest = () => data<UniversityAccount>(api.delete(`${SUB}/request`));
export const inviteTeacher = (email: string) =>
    data<UniversityAccount & { code: string; sent: boolean }>(api.post('/api/university/teachers/invite', { email }));
export const revokeTeacherInvite = (id: number) => data<UniversityAccount>(api.delete(`/api/university/invites/${id}`));
export const disconnectTeacher = (userId: number) => data<UniversityAccount>(api.delete(`/api/university/teachers/${userId}`));
export const fetchTeacherAccess = () => data<TeacherAccess>(api.get('/api/account/access'));
export const previewTeacherInvite = (code: string) =>
    data<TeacherInvitePreview>(api.post('/api/account/organization-invites/preview', { code }));
export const acceptTeacherInvite = (code: string, becomeTeacher: boolean) =>
    data<TeacherInvitePreview>(api.post('/api/account/organization-invites/accept', { code, become_teacher: becomeTeacher }));

/** Дата без времени («2027-03-31») на языке интерфейса. */
export const dayLabel = (value: string, language: string) => new Date(`${value}T00:00:00`).toLocaleDateString(language);

const uni = (id: number) => `/api/university/groups/${id}`;
export const fetchOrganizationGroup = (id: number) => data<OrganizationGroup>(api.get(uni(id)));
export const fetchOrganizationCatalog = () => data<CatalogItem[]>(api.get('/api/university/catalog'));
export const renameOrganizationGroup = (id: number, name: string, description: string | null) =>
    data<OrganizationGroup>(api.put(uni(id), { name, description }));
export const setOrganizationArchived = (id: number, archived: boolean) =>
    data<OrganizationGroup>(api.post(`${uni(id)}/${archived ? 'archive' : 'restore'}`));
export const assignInOrganization = (id: number, item: CatalogItem, dueAt: string | null) =>
    data<OrganizationGroup>(api.post(`${uni(id)}/assignments`, {
        content_type: item.content_type, content_id: item.content_id, due_at: dueAt,
    }));
export const withdrawInOrganization = (id: number, assignmentId: number) =>
    data<OrganizationGroup>(api.post(`${uni(id)}/assignments/${assignmentId}/withdraw`));

export const fetchMyGroup = () => data<{ group: MyGroup | null }>(api.get('/api/account/group'));
export const leaveMyGroup = () => data<{ group: null }>(api.post('/api/account/group/leave'));

export const previewInvite = (code: string) => data<InvitePreview>(api.post('/api/invites/preview', { code }));
export const acceptInvite = (code: string) => data<InvitePreview>(api.post('/api/invites/accept', { code }));

type ApiError = { response?: { status?: number; data?: { detail?: string | { code?: string; message?: string } } } };

export function errorInfo(error: unknown): { status?: number; code?: string; message?: string } {
    const response = (error as ApiError)?.response;
    const detail = response?.data?.detail;
    return typeof detail === 'string'
        ? { status: response?.status, message: detail }
        : { status: response?.status, code: detail?.code, message: detail?.message };
}

/** Даты сервера — UTC без пояса. */
export const serverDate = (value: string) => new Date(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`);
