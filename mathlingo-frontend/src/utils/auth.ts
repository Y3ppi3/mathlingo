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

/** Ошибка входа с кодом для перевода (login.errors.*). */
export class AdminLoginError extends Error {
    constructor(public code: 'invalid' | 'rate_limited' | 'mfa_invalid' | 'mfa_expired' | 'network') { super(code); }
}

const finishLogin = async (response: Response): Promise<AdminLoginResponse> => {
    const adminData = await response.json();
    saveAdminSession({ id: adminData.id, username: adminData.username, role: adminData.role });
    return adminData;
};

/** Шаг 1. Если у сотрудника включена MFA — сессии ещё нет, ответ { mfaRequired: true }. */
export const adminLogin = async (email: string, password: string): Promise<AdminLoginResponse | { mfaRequired: true }> => {
    // credentials: 'include' — сервер ставит httpOnly-куку admin_token (или
    // промежуточную куку второго шага); в теле ответа токена нет.
    let response: Response;
    try {
        response = await fetch(`${API_BASE}/admin/login`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password })
        });
    } catch {
        throw new AdminLoginError('network');
    }
    if (response.status === 429) throw new AdminLoginError('rate_limited');
    if (!response.ok) throw new AdminLoginError('invalid');
    const body = await response.clone().json();
    if (body && body.mfa_required === true) return { mfaRequired: true };
    return finishLogin(response);
};

/** Шаг 2: код из приложения или одноразовый код восстановления. */
export const adminLoginMfa = async (input: { code?: string; recovery_code?: string }): Promise<AdminLoginResponse> => {
    let response: Response;
    try {
        response = await fetch(`${API_BASE}/admin/login/mfa`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
        });
    } catch {
        throw new AdminLoginError('network');
    }
    if (response.status === 429) throw new AdminLoginError('rate_limited');
    if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new AdminLoginError(body?.detail?.code === 'mfa_session_expired' ? 'mfa_expired' : 'mfa_invalid');
    }
    return finishLogin(response);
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