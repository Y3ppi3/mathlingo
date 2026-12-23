// src/utils/adminSession.ts
//
// UI hints about the staff session. The session itself is the httpOnly cookie
// `admin_token`, invisible to JS. What is kept here (id, name, role) is not a
// credential: it only decides which navigation to show. The server re-checks
// the session and role on every request.
import { clearCsrfToken } from '../api/csrf';

const KEYS = ['adminId', 'adminUsername', 'adminRole'] as const;

export interface AdminSessionInfo {
    id: number;
    username: string;
    role: string;
}

export function saveAdminSession(info: AdminSessionInfo): void {
    localStorage.setItem('adminId', String(info.id));
    localStorage.setItem('adminUsername', info.username);
    localStorage.setItem('adminRole', info.role);
    // Bearer token of the pre-audit version: remove it wherever it is left.
    localStorage.removeItem('adminToken');
}

export function clearAdminSession(): void {
    KEYS.forEach((key) => localStorage.removeItem(key));
    localStorage.removeItem('adminToken');
    clearCsrfToken('admin');
}

export function hasAdminSession(): boolean {
    return localStorage.getItem('adminRole') !== null;
}
