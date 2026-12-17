// src/games/learningContext.ts
//
// Контекст, в котором запущена игра (docs/LEARNING_ARCHITECTURE.md):
//
// * Назначение. Игра, открытая из назначения, получает в адресе
//   ?assignment=<id>&stage=<ключ этапа>. Запись результата (прогресс уровня,
//   попытка сценарной игры) несёт эти поля — сервер засчитывает результат в
//   назначение. Без них это самостоятельная практика: она пишет общий
//   прогресс, но назначение не закрывает.
//
// * Предпросмотр администратора. Пока открыт предпросмотр, студенческий
//   API-клиент не пишет ничего: прогресс, телеметрия, сохранения и попытки
//   отвечают заглушкой на клиенте (studentApi.ts), а конфиг сценария берётся
//   из админского эндпоинта. Сервер дополнительно не примет запись без
//   студенческой сессии — но полагаться только на это нельзя: у администратора
//   в том же браузере может быть открыта и сессия ученика.

export interface AssignmentContext {
    assignment_id: number;
    stage_key?: string;
}

export function assignmentContext(search: string = typeof window !== 'undefined' ? window.location.search : ''): AssignmentContext | null {
    const params = new URLSearchParams(search);
    const raw = params.get('assignment');
    const id = raw && /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const stage = params.get('stage');
    return { assignment_id: id, ...(stage && /^[A-Za-z0-9_-]{1,64}$/.test(stage) ? { stage_key: stage } : {}) };
}

/** Ссылка на запуск игры из назначения (тот же маршрут + контекст). */
export function withAssignment(path: string, assignmentId: number, stageKey?: string): string {
    const params = new URLSearchParams({ assignment: String(assignmentId) });
    if (stageKey) params.set('stage', stageKey);
    return `${path}${path.includes('?') ? '&' : '?'}${params.toString()}`;
}

let previewDepth = 0;

export const isPreviewMode = () => previewDepth > 0;

/** Включить предпросмотр; возвращает функцию выключения. */
export function enterPreviewMode(): () => void {
    previewDepth += 1;
    let left = false;
    return () => {
        if (left) return;
        left = true;
        previewDepth = Math.max(0, previewDepth - 1);
    };
}

/** Событие с результатом записи в назначение — его показывает AssignmentNotice. */
export const ASSIGNMENT_RESULT_EVENT = 'ml:assignment-result';

export interface AssignmentResultDetail { recorded: boolean; completed?: boolean; reason?: string }

export function announceAssignmentResult(detail: AssignmentResultDetail): void {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent<AssignmentResultDetail>(ASSIGNMENT_RESULT_EVENT, { detail }));
}
