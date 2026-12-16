// src/utils/auth.ts — сессия администратора
import { API_BASE } from '../config/apiBase';
import { clearAdminSession, hasAdminSession, saveAdminSession } from './adminSession';

// Ответ бэкенда на вход администратора.
export interface AdminLoginResponse {
    id: number;
    username: string;
    email: string;
    role: AdminRole;
    [key: string]: unknown;
}

// Студенческие login/register/logout/isAuthenticated отсюда удалены
// (TECHNICAL_DEBT_CLEANUP.md): они не импортировались, а login/register
// писали id и имя пользователя в localStorage. Сессией студента управляет
// только AuthContext.

// Функции для администраторов - переименованы, чтобы избежать конфликтов
export type AdminRole = 'superadmin' | 'content_manager' | 'teacher';

export const adminLogin = async (email: string, password: string): Promise<AdminLoginResponse> => {
    // credentials: 'include' — сервер ставит httpOnly-куку admin_token; в теле
    // ответа токена больше нет.
    const response = await fetch(`${API_BASE}/admin/login`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
    });

    if (response.status === 429) {
        throw new Error("Слишком много попыток входа. Попробуйте позже.");
    }
    if (!response.ok) {
        throw new Error("Неверные учетные данные администратора");
    }

    const adminData = await response.json();
    saveAdminSession({ id: adminData.id, username: adminData.username, role: adminData.role });
    return adminData;
};

export const adminLogout = async (): Promise<void> => {
    try {
        // Отзыв токена на сервере: копия куки после выхода не работает.
        await fetch(`${API_BASE}/admin/logout`, { method: "POST", credentials: "include" });
    } catch {
        // Сеть недоступна — локальное состояние всё равно сбрасываем.
    } finally {
        clearAdminSession();
    }
};

export const isAdminAuthenticated = (): boolean => hasAdminSession();

export const getAdminRole = (): AdminRole | null => {
    return (localStorage.getItem('adminRole') as AdminRole | null);
};

// RBAC — только UX (скрыть/показать кнопку). Сервер перепроверяет права
// на каждом мутирующем эндпоинте независимо от того, что показано в UI.
export const adminHasRole = (...roles: AdminRole[]): boolean => {
    const role = getAdminRole();
    return role !== null && roles.includes(role);
};