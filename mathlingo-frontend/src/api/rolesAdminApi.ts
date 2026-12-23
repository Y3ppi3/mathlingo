// Роли и вузы в админке (superadmin), docs/ROLES.md.
import { adminApi, unwrap } from './adminApi';
import type { AccountRole } from './teacherApi';

export interface AccountItem { id: number; username: string; email: string; role: AccountRole }
export interface OrganizationItem {
    id: number; name: string;
    representative: { id: number; username: string; active: boolean };
    teachers: { id: number; username: string }[];
}

export interface SubscriptionRow {
    id: number; organization: string; status: 'requested' | 'active' | 'cancelled'; seats: number; months: number;
    starts_on: string | null; ends_on: string | null; document: string | null; expired: boolean; seats_used: number;
}

const B = '/admin/learning';
// adminApi отдаёт 4xx как обычный ответ: без unwrap отказ выглядел бы успехом.
const data = unwrap;

export const rolesAdmin = {
    accounts: (q: string) => data<AccountItem[]>(adminApi.get(`${B}/accounts`, { params: { q } })),
    teachers: () => data<AccountItem[]>(adminApi.get(`${B}/accounts`, { params: { role: 'teacher' } })),
    subscriptions: () => data<SubscriptionRow[]>(adminApi.get(`${B}/subscriptions`)),
    activate: (id: number, document: string) => data(adminApi.post(`${B}/subscriptions/${id}/activate`, { document })),
    cancel: (id: number) => data(adminApi.post(`${B}/subscriptions/${id}/cancel`)),
    organizations: () => data<OrganizationItem[]>(adminApi.get(`${B}/organizations`)),
    setRole: (userId: number, role: AccountRole, organizationName?: string) =>
        data(adminApi.put(`${B}/accounts/${userId}/role`, { role, organization_name: organizationName ?? null })),
    setTeachers: (organizationId: number, change: { add?: number[]; remove?: number[] }) =>
        data(adminApi.put(`${B}/organizations/${organizationId}/teachers`, { add: change.add ?? [], remove: change.remove ?? [] })),
};
