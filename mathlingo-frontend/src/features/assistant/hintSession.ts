// src/features/assistant/hintSession.ts
//
// Состояние помощника для ОДНОЙ попытки решения (задание × пользователь).
// Чистый редьюсер без React и сети — логику прогрессии и проактивных
// подсказок можно проверить тестами напрямую.
//
//  - Подсказки идут строго по уровням 1 → max; повтор того же уровня не
//    запрашивается (кнопка «Ещё подсказка» берёт следующий).
//  - Проактивное предложение — только после нескольких НЕВЕРНЫХ ответов
//    (не по таймеру бездействия: ученик может просто думать), не чаще одного
//    раза на задание и не чаще раза в OFFER_COOLDOWN_MS между заданиями.
//  - Смена задания или аккаунта — новое состояние; смена языка — нет:
//    хранятся ключи и параметры, текст рендерится на текущем языке.
import type { ExamHint } from '../../api/studentApi';

export type Reaction =
    | 'open' | 'incorrect1' | 'incorrect2' | 'incorrect3'
    | 'correct' | 'correctAfterHints';

export interface HintSessionState {
    scope: string;              // `${userId}:${taskId}`
    hints: ExamHint[];
    maxLevel: number;
    loading: boolean;
    error: 'rateLimited' | 'failed' | 'off' | null;
    wrongAttempts: number;
    offerVisible: boolean;
    offeredAt: number | null;   // когда последний раз предлагали (между заданиями)
    offeredThisTask: boolean;
    reaction: Reaction | null;
    solved: boolean;
}

export const WRONG_ATTEMPTS_BEFORE_OFFER = 2;
export const OFFER_COOLDOWN_MS = 3 * 60 * 1000;
export const DEFAULT_MAX_LEVEL = 4;

export type HintAction =
    | { type: 'reset'; scope: string }
    | { type: 'request' }
    | { type: 'received'; hint: ExamHint }
    | { type: 'failed'; rateLimited: boolean; off?: boolean }
    | { type: 'cancelled' }
    | { type: 'answered'; correct: boolean; proactive: boolean; now: number }
    | { type: 'dismissOffer' };

export function initialHintState(scope: string, offeredAt: number | null = null): HintSessionState {
    return {
        scope, hints: [], maxLevel: DEFAULT_MAX_LEVEL, loading: false, error: null,
        wrongAttempts: 0, offerVisible: false, offeredAt, offeredThisTask: false, reaction: 'open', solved: false,
    };
}

export function nextLevel(state: HintSessionState): number | null {
    const last = state.hints[state.hints.length - 1];
    const level = last ? last.level + 1 : 1;
    return level <= state.maxLevel ? level : null;
}

export function hintReducer(state: HintSessionState, action: HintAction): HintSessionState {
    switch (action.type) {
        case 'reset':
            // offeredAt переживает смену задания — это общий лимит частоты.
            return initialHintState(action.scope, state.offeredAt);
        case 'request':
            return { ...state, loading: true, error: null, offerVisible: false };
        case 'received': {
            // Ответ для уже неактуального задания отбрасывается вызывающим кодом;
            // здесь — защита от дубля уровня.
            if (state.hints.some((h) => h.level === action.hint.level)) {
                return { ...state, loading: false };
            }
            return {
                ...state,
                loading: false,
                hints: [...state.hints, action.hint],
                maxLevel: action.hint.max_level,
                reaction: null,
            };
        }
        case 'failed':
            // off — администратор выключил помощника: подсказки больше не предлагаем.
            return { ...state, loading: false, offerVisible: false, error: action.off ? 'off' : action.rateLimited ? 'rateLimited' : 'failed' };
        case 'cancelled':
            // Ученик перестал ждать: без ошибки, кнопка подсказки снова доступна.
            return { ...state, loading: false, error: null };
        case 'answered': {
            if (action.correct) {
                return {
                    ...state, solved: true, offerVisible: false,
                    reaction: state.hints.length > 0 ? 'correctAfterHints' : 'correct',
                };
            }
            const wrongAttempts = state.wrongAttempts + 1;
            const reaction: Reaction = wrongAttempts === 1 ? 'incorrect1' : wrongAttempts === 2 ? 'incorrect2' : 'incorrect3';
            const cooledDown = state.offeredAt === null || action.now - state.offeredAt >= OFFER_COOLDOWN_MS;
            const shouldOffer = action.proactive
                && wrongAttempts >= WRONG_ATTEMPTS_BEFORE_OFFER
                && !state.offeredThisTask
                && cooledDown
                && nextLevel(state) !== null;
            return {
                ...state,
                wrongAttempts,
                reaction,
                offerVisible: shouldOffer,
                offeredAt: shouldOffer ? action.now : state.offeredAt,
                offeredThisTask: state.offeredThisTask || shouldOffer,
            };
        }
        case 'dismissOffer':
            return { ...state, offerVisible: false };
        default:
            return state;
    }
}
