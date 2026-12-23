// src/platform/android/backNavigation.ts
//
// Системная кнопка «Назад» Android — чистая логика решения (без DOM и Tauri),
// проверяется юнит-тестами. Порядок:
//  1. открыто модальное окно — закрываем его, экран не покидаем;
//  2. корневой экран (лендинг; дашборд у вошедшего) — выход из приложения
//     только по второму нажатию за 2 с: случайно не закрыть;
//  3. упражнение или игра — уйти только по второму нажатию за 2 с;
//  4. есть история WebView — шаг назад;
//  5. истории нет (открыли сразу глубокий экран) — на корневой экран.
// Петля «дашборд → назад → вход → снова дашборд» невозможна: с корневого
// экрана назад не ходим, только выходим.

export type BackAction =
    | { kind: 'close-overlay' }
    | { kind: 'arm'; reason: 'exit' | 'leave' }
    | { kind: 'exit' }
    | { kind: 'history-back' }
    | { kind: 'navigate'; to: string };

export interface BackInput {
    path: string;
    canGoBack: boolean;
    overlayOpen: boolean;
    authenticated: boolean;
    /** Подтверждение, «взведённое» предыдущим нажатием и ещё не истёкшее. */
    armed: 'exit' | 'leave' | null;
}

/** Сколько ждать второго нажатия, мс. */
export const CONFIRM_MS = 2000;

const EXERCISE = [
    /^\/subject\/[^/]+\/task-group\/[^/]+$/,
    /^\/subject\/[^/]+\/skill\/[^/]+\/diagnostic$/,
    /^\/subject\/[^/]+\/game\/[^/]+$/,
    /^\/subject\/[^/]+\/games\/[^/]+$/,
    /^\/exam\/train$/,
    /^\/games\/quiz\/[^/]+$/,
    /^\/games\/(?!leaderboard$)[^/]+$/,
];

export function isExercisePath(path: string): boolean {
    const p = path.replace(/\/+$/, '') || '/';
    return EXERCISE.some((re) => re.test(p));
}

export function homePath(authenticated: boolean): string {
    return authenticated ? '/dashboard' : '/';
}

export function decideBack(input: BackInput): BackAction {
    if (input.overlayOpen) return { kind: 'close-overlay' };
    const path = input.path.replace(/\/+$/, '') || '/';
    if (path === '/' || path === homePath(input.authenticated)) {
        return input.armed === 'exit' ? { kind: 'exit' } : { kind: 'arm', reason: 'exit' };
    }
    if (isExercisePath(path) && input.armed !== 'leave') return { kind: 'arm', reason: 'leave' };
    if (input.canGoBack) return { kind: 'history-back' };
    return { kind: 'navigate', to: homePath(input.authenticated) };
}
