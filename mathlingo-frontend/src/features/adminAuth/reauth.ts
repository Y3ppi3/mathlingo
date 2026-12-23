// src/features/adminAuth/reauth.ts — повторная аутентификация сотрудника перед
// чувствительным действием (docs/ADMIN_MFA.md). Сервер отвечает 403
// {code: "reauth_required"}; перехватчик adminApi просит открытый диалог
// подтвердить вход и повторяет запрос один раз. Нет диалога — ошибка уходит
// вызывающему коду как есть.
type Handler = () => Promise<boolean>;
let handler: Handler | null = null;
let inflight: Promise<boolean> | null = null;

export function registerReauthHandler(h: Handler): () => void {
    handler = h;
    return () => { if (handler === h) handler = null; };
}

/** Одновременные запросы ждут один и тот же диалог. */
export function requestReauth(): Promise<boolean> {
    if (!handler) return Promise.resolve(false);
    if (!inflight) inflight = handler().finally(() => { inflight = null; });
    return inflight;
}

export const isReauthRequired = (data: unknown) =>
    !!data && typeof data === 'object' && (data as { detail?: { code?: string } }).detail?.code === 'reauth_required';

export const isMfaEnrollmentRequired = (data: unknown) =>
    !!data && typeof data === 'object' && (data as { detail?: { code?: string } }).detail?.code === 'mfa_enrollment_required';
