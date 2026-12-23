// src/api/platformApi.ts — обратная связь и уведомления ученика (docs/ADMIN_PANEL.md).
import { api } from './studentApi';


export type FeedbackCategory = 'math_error' | 'game_error' | 'technical' | 'bad_hint' | 'ui' | 'translation' | 'suggestion';

export const sendFeedback = async (body: {
    category: FeedbackCategory; message: string; ref_type?: string; ref_id?: string;
    context?: Record<string, string>; website?: string;
}): Promise<{ id: number | null; status: string; duplicate?: boolean }> => {
    const response = await api.post('/api/feedback', body);
    return response.data;
};

export interface StudentNotification {
    id: number; kind: string; params: Record<string, string | number | null>; link: string | null; read: boolean; created_at: string;
}

export const fetchNotifications = async (): Promise<{ unread: number; items: StudentNotification[] }> => {
    const response = await api.get('/api/notifications', { params: { limit: 30 } });
    return response.data;
};

export const markNotificationRead = async (id: number) => (await api.post(`/api/notifications/${id}/read`)).data;
export const markAllNotificationsRead = async () => (await api.post('/api/notifications/read-all')).data;
