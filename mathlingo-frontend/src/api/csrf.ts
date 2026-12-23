// src/api/csrf.ts
//
// CSRF tokens for cookie sessions (see mathlingo-backend/app/security.py).
//
// Both sessions live in httpOnly cookies that JS cannot read: the student one
// (`token`) and the staff one (`admin_token`). Each has its own CSRF token,
// issued in the X-CSRF-Token header of GET /api/me and GET /admin/me. Every
// POST/PUT/PATCH/DELETE has to echo the token of the session it acts under.
// Tokens are kept in memory only: never in localStorage, never logged.
import type { AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { API_BASE } from '../config/apiBase';

export type CsrfScope = 'user' | 'admin';

const ISSUER: Record<CsrfScope, string> = { user: '/api/me', admin: '/admin/me' };
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const tokens: Record<CsrfScope, string | null> = { user: null, admin: null };

/** Admin endpoints always act under the staff session. Any other request
 *  sent from an admin panel page does too: a few panels reach shared or legacy
 *  endpoints (/gamification, /api/tasks) and an admin is usually not logged in
 *  as a student at the same time. */
export function scopeForUrl(url: string | undefined): CsrfScope {
    if (url?.startsWith('/admin')) return 'admin';
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
        return 'admin';
    }
    return 'user';
}

export function getCsrfToken(scope: CsrfScope): string | null {
    return tokens[scope];
}

export function clearCsrfToken(scope?: CsrfScope): void {
    if (scope) tokens[scope] = null;
    else tokens.user = tokens.admin = null;
}

function remember(url: string | undefined, headers: AxiosResponse['headers'] | Headers): void {
    const value = headers instanceof Headers ? headers.get('x-csrf-token') : headers?.['x-csrf-token'];
    if (!value || !url) return;
    if (url.startsWith(ISSUER.admin)) tokens.admin = value;
    else if (url.startsWith(ISSUER.user)) tokens.user = value;
}

/** Fetches a fresh token with plain fetch, outside the axios interceptors. */
export async function fetchCsrfToken(scope: CsrfScope): Promise<string | null> {
    try {
        const response = await fetch(`${API_BASE}${ISSUER[scope]}`, { credentials: 'include' });
        if (!response.ok) return null;
        remember(ISSUER[scope], response.headers);
        return tokens[scope];
    } catch {
        return null;
    }
}

type RetriableConfig = InternalAxiosRequestConfig & { _csrfRetry?: boolean };

/**
 * Adds the CSRF header to mutating requests and retries once with a fresh
 * token when the server reports a missing or expired one. Install it before
 * any other response interceptor: adminApi turns errors into resolved
 * responses, and the retry must see the 403 first.
 */
export function installCsrf(instance: AxiosInstance): void {
    instance.interceptors.request.use(async (config) => {
        const method = config.method?.toUpperCase() ?? 'GET';
        if (MUTATING.has(method)) {
            const scope = scopeForUrl(config.url);
            const token = tokens[scope] ?? (await fetchCsrfToken(scope));
            if (token) config.headers['X-CSRF-Token'] = token;
        }
        return config;
    });

    instance.interceptors.response.use(
        (response) => {
            remember(response.config.url, response.headers);
            return response;
        },
        async (error) => {
            const original = error.config as RetriableConfig | undefined;
            const detail = error.response?.data?.detail;
            if (
                error.response?.status === 403 &&
                typeof detail === 'string' &&
                detail.includes('CSRF') &&
                original &&
                !original._csrfRetry
            ) {
                original._csrfRetry = true;
                const scope = scopeForUrl(original.url);
                clearCsrfToken(scope);
                const fresh = await fetchCsrfToken(scope);
                if (fresh) {
                    original.headers['X-CSRF-Token'] = fresh;
                    return instance.request(original);
                }
            }
            return Promise.reject(error);
        },
    );
}
