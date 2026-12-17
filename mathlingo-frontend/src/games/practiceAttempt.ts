// src/games/practiceAttempt.ts
//
// Политика ответа в тренировочных играх с выбором варианта («Приближение»,
// «Наполнение», «Наклон»). Раньше первый же неверный выбор сразу показывал
// правильный ответ — ученик видел решение, ничего не попытавшись понять,
// а угадывание стоило столько же, сколько знание.
//
// Теперь (docs/GAMES_AUDIT.md, «Политика раскрытия ответа»):
//   1-я попытка верна        → полный балл, серия растёт;
//   1-я неверна              → подсказка, выбранный вариант гаснет, ответ НЕ раскрыт;
//   2-я верна                → половина балла, серия не растёт и не сбрасывается;
//   2-я неверна              → разбор: правильный ответ и объяснение, 0 баллов.
// Чистая функция без React — её проверяют тесты, игры только рисуют.

export type AttemptPhase = 'answering' | 'hinted' | 'resolved';
export type AttemptOutcome = 'first_try' | 'after_hint' | 'revealed';

export interface AttemptState {
    phase: AttemptPhase;
    /** Отклонённые варианты (гаснут и не нажимаются). */
    wrong: string[];
    /** Последний выбранный вариант. */
    selected: string | null;
    outcome: AttemptOutcome | null;
}

export const FULL_POINTS = 10;
export const HINT_POINTS = 5;

export const initialAttempt = (): AttemptState => ({ phase: 'answering', wrong: [], selected: null, outcome: null });

export interface AttemptStep {
    state: AttemptState;
    /** Баллы за этот шаг (начисляются один раз, при завершении вопроса). */
    points: number;
    /** Как изменить серию: 'grow' — +1, 'keep' — без изменений, 'reset' — в ноль. */
    streak: 'grow' | 'keep' | 'reset';
}

export function answer(state: AttemptState, option: string, correct: string): AttemptStep {
    if (state.phase === 'resolved' || state.wrong.includes(option)) {
        return { state, points: 0, streak: 'keep' };
    }
    const isCorrect = option === correct;
    if (state.phase === 'answering') {
        if (isCorrect) {
            return { state: { phase: 'resolved', wrong: [], selected: option, outcome: 'first_try' }, points: FULL_POINTS, streak: 'grow' };
        }
        return { state: { phase: 'hinted', wrong: [option], selected: option, outcome: null }, points: 0, streak: 'keep' };
    }
    // phase === 'hinted'
    if (isCorrect) {
        return { state: { ...state, phase: 'resolved', selected: option, outcome: 'after_hint' }, points: HINT_POINTS, streak: 'keep' };
    }
    return {
        state: { phase: 'resolved', wrong: [...state.wrong, option], selected: option, outcome: 'revealed' },
        points: 0,
        streak: 'reset',
    };
}

/** Подсказка для второй попытки: первая из hints задачи или общая. */
export const hintFor = (hints: string[] | undefined, fallback: string): string => (hints && hints[0]) || fallback;

/** Объяснение в разборе: последняя (самая полная) подсказка задачи. */
export const explanationFor = (hints: string[] | undefined): string | null =>
    hints && hints.length ? hints[hints.length - 1] : null;

/** Вид варианта ответа в текущей фазе — общая раскраска для трёх игр. */
export type OptionLook = 'idle' | 'rejected' | 'correct' | 'muted';
export function optionLook(state: AttemptState, option: string, correct: string): OptionLook {
    if (state.wrong.includes(option)) return 'rejected';
    if (state.phase === 'resolved') return option === correct ? 'correct' : 'muted';
    return 'idle';
}

/** Классы вариантов по виду — общие для трёх игр. */
export const OPTION_LOOK_CLASS: Record<OptionLook, string> = {
    idle: 'bg-gray-50 dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-700 dark:text-white hover:border-brand',
    rejected: 'bg-cardinal/10 border-cardinal text-cardinal line-through opacity-80',
    correct: 'bg-feather/10 border-feather text-feather-shade dark:text-feather',
    muted: 'bg-gray-50 dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-400 dark:text-slate-500',
};
