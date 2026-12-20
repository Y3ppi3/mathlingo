// src/api/adminSecurityApi.ts — MFA сотрудника и повторная аутентификация
// (docs/ADMIN_MFA.md). Секрет TOTP приходит один раз (setup) и живёт только в
// состоянии формы настройки — ни в localStorage, ни в sessionStorage.
import { adminApi, unwrap } from './adminApi';

export interface MfaStatus {
    enabled: boolean; pending: boolean; enabled_at: string | null;
    recovery_remaining: number; required: boolean; available: boolean;
}

export const adminSecurity = {
    status: () => unwrap<MfaStatus>(adminApi.get('/admin/mfa')),
    setup: () => unwrap<{ secret: string; otpauth_uri: string }>(adminApi.post('/admin/mfa/setup')),
    enable: (code: string) => unwrap<{ recovery_codes: string[] }>(adminApi.post('/admin/mfa/enable', { code })),
    regenerate: (code: string) => unwrap<{ recovery_codes: string[] }>(adminApi.post('/admin/mfa/recovery-codes', { code })),
    disable: (body: { password: string; code?: string; recovery_code?: string }) =>
        unwrap<{ ok: boolean }>(adminApi.post('/admin/mfa/disable', body)),
    reauth: (body: { password: string; code?: string }) =>
        unwrap<{ ok: boolean }>(adminApi.post('/admin/reauth', body, { _reauthRetry: true } as object)),
};
