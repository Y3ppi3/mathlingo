// Код приглашения переживает вход и регистрацию в пределах вкладки.
const KEY = 'mathlingo.pendingInvite';

export function pendingInvite(): string | null {
    try { return sessionStorage.getItem(KEY); } catch { return null; }
}

export function rememberInvite(code: string | null): void {
    try {
        if (code) sessionStorage.setItem(KEY, code);
        else sessionStorage.removeItem(KEY);
    } catch { /* хранилище недоступно — ссылку можно открыть ещё раз */ }
}

// Приглашение преподавателя от вуза — отдельным ключом.
const TEACHER_KEY = 'mathlingo.pendingTeacherInvite';

export function pendingTeacherInvite(): string | null {
    try { return sessionStorage.getItem(TEACHER_KEY); } catch { return null; }
}

export function rememberTeacherInvite(code: string | null): void {
    try {
        if (code) sessionStorage.setItem(TEACHER_KEY, code);
        else sessionStorage.removeItem(TEACHER_KEY);
    } catch { /* хранилище недоступно — ссылку можно открыть ещё раз */ }
}

/** Куда вернуть после входа человека, пришедшего по приглашению. */
export const inviteReturn = (): string | null =>
    pendingTeacherInvite() ? '/organization-invite' : pendingInvite() ? '/join' : null;
