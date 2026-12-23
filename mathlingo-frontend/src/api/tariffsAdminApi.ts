// Выдача платного доступа сотрудником (superadmin), docs/TARIFFS.md.
import { adminApi, unwrap } from './adminApi';
import type { Offer } from './tariffsApi';

export interface SubscriptionGrant {
    id: number; user: { id: number; username: string; email: string }; plan: 'student' | 'teacher'; months: number;
    price_rub: number | null; status: 'active' | 'cancelled'; starts_on: string; ends_on: string;
    document: string | null; expired: boolean;
}

const B = '/admin/learning/user-subscriptions';
export const tariffsAdmin = {
    list: () => unwrap<{ catalog: Offer[]; items: SubscriptionGrant[] }>(adminApi.get(B)),
    grant: (account: string, code: string, document: string) =>
        unwrap<SubscriptionGrant>(adminApi.post(B, { account, code, document })),
    cancel: (id: number) => unwrap<SubscriptionGrant>(adminApi.post(`${B}/${id}/cancel`)),
};
