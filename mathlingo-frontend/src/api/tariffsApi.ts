// Тарифы (ВКР-07, docs/TARIFFS.md): что подключено и что можно купить.
import { api } from './studentApi';
import type { AccountRole } from './teacherApi';

export interface Offer { code: string; plan: 'student' | 'teacher'; months: number; price_rub: number; monthly_rub: number }
export interface MySubscription {
    role: AccountRole;
    paid: boolean;
    until: string | null;
    source: 'personal' | 'organization' | null;
    organization: string | null;
    features: { ads: boolean; ai: boolean; teaching: boolean };
    offers: Offer[];
    payment_available: boolean;
}

export const fetchMySubscription = async (): Promise<MySubscription> => (await api.get('/api/account/subscription')).data;
