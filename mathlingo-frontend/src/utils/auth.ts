// src/utils/auth.ts (исправленный)
import { getCurrentUser } from '../api/studentApi';
import { API_BASE } from '../config/apiBase';
import { clearAdminSession, hasAdminSession, saveAdminSession } from './adminSession';

// Ответ бэкенда на вход. Раньше стояло Promise<any>, и любая опечатка в поле
// проходила молча до самого рантайма.
export interface LoginResponse {
    id: number;
    username: string;
    email: string;
    [key: string]: unknown;
}

export interface AdminLoginResponse extends LoginResponse {
    role: AdminRole;
}

// Функции для обычных пользователей
export const login = async (email: string, password: string): Promise<LoginResponse> => {
    try {
        const response = await fetch(`${API_BASE}/api/login/`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password }),
            credentials: "include",
        });

        if (!response.ok) {
            throw new Error("Неверные учетные данные");
        }

        const userData = await response.json();
        localStorage.setItem('userId', userData.id.toString());
        localStorage.setItem('username', userData.username);
        return userData;
    } catch (err) {
        console.error("Ошибка входа:", err);
        throw err;
    }
};

export const register = async (username: string, email: string, password: string): Promise<LoginResponse> => {
    try {
        const response = await fetch(`${API_BASE}/api/register/`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, email, password }),
            credentials: "include",
        });

        if (!response.ok) {
            throw new Error("Ошибка при регистрации");
        }

        const userData = await response.json();
        localStorage.setItem('userId', userData.id.toString());
        localStorage.setItem('username', userData.username);
        return userData;
    } catch (err) {
        console.error("Ошибка регистрации:", err);
        throw err;
    }
};

export const logout = async (): Promise<void> => {
    // Очищаем локальное хранилище
    localStorage.removeItem('userId');
    localStorage.removeItem('username');

    // Отправляем запрос на сервер для удаления cookie
    try {
        await fetch(`${API_BASE}/api/logout/`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
        });
    } catch (err) {
        console.error("Ошибка при выходе:", err);
    }
};

export const isAuthenticated = async (): Promise<boolean> => {
    try {
        await getCurrentUser();
        return true;
    } catch {
        return false;
    }
};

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