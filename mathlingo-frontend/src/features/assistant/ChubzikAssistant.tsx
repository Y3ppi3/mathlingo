// src/features/assistant/ChubzikAssistant.tsx
//
// Помощник Чубзик в упражнении (LEARNING_ASSISTANT.md). Стоит ПОД полем
// ответа, в потоке документа: не перекрывает условие, формулы и кнопки.
// Можно свернуть и отключить проактивные предложения; подсказка по кнопке
// доступна всегда. Текст подсказки — живая область (aria-live), поэтому его
// слышат экранные дикторы.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Lightbulb } from 'lucide-react';
import Chubzik from '../../components/mascot/Chubzik';
import { isChubzikState, type ChubzikState } from '../../components/mascot/chubzikStates';
import { requestExamHint, type ExamHint } from '../../api/studentApi';
import { hintReducer, initialHintState, nextLevel, type HintSessionState } from './hintSession';
import { readAssistantPrefs, writeAssistantPrefs } from './prefs';

export interface ChubzikAssistantHandle {
    /** Сообщить о проверенном ответе (для реакции, проактивной подсказки и
     *  разбора ошибки AI-пояснением; ответ уходит на сервер только с запросом подсказки). */
    reportAnswer: (correct: boolean, answer?: string) => void;
    /** Сколько подсказок открыто в этой попытке (уходит в /attempt). */
    hintsUsed: () => number;
}

interface Props {
    taskId: number;
    /** id пользователя: при смене аккаунта состояние начинается заново. */
    userId: number | null;
    /** Сколько заданий решено за подход — для итоговой реакции. */
    solvedInSession?: number;
}

function animationFor(state: HintSessionState): ChubzikState {
    if (state.loading) return 'thinking';
    if (state.offerVisible) return 'encouraging';
    switch (state.reaction) {
        case 'correct':
        case 'correctAfterHints':
            return 'celebrating';
        case 'incorrect1':
        case 'incorrect2':
        case 'incorrect3':
            return 'encouraging';
        case 'open':
            return 'idle';
        default: {
            const last = state.hints[state.hints.length - 1];
            return last && isChubzikState(last.animation) ? last.animation : 'thinking';
        }
    }
}

const ChubzikAssistant = forwardRef<ChubzikAssistantHandle, Props>(function ChubzikAssistant(
    { taskId, userId, solvedInSession = 0 }, ref,
) {
    const { t, i18n } = useTranslation('assistant');
    const scope = `${userId ?? 'guest'}:${taskId}`;
    const [state, dispatch] = useReducer(hintReducer, scope, (s) => initialHintState(s));
    const [prefs, setPrefs] = useState(readAssistantPrefs);
    const scopeRef = useRef(scope);
    const lastAnswerRef = useRef<string | undefined>(undefined);
    const abortRef = useRef<AbortController | null>(null);

    // Новое задание или другой аккаунт — новая попытка.
    useEffect(() => {
        scopeRef.current = scope;
        lastAnswerRef.current = undefined;
        abortRef.current?.abort();
        dispatch({ type: 'reset', scope });
    }, [scope]);
    useEffect(() => () => abortRef.current?.abort(), []);

    const level = nextLevel(state);

    const ask = useCallback(async () => {
        if (level === null || state.loading) return;
        const requestedScope = scope;
        dispatch({ type: 'request' });
        const controller = new AbortController();
        abortRef.current = controller;
        try {
            const hint = await requestExamHint(taskId, level, {
                attempts: state.wrongAttempts, last_answer: lastAnswerRef.current, locale: i18n.language,
            }, controller.signal);
            // Ответ для уже сменившегося задания/аккаунта не показываем.
            if (scopeRef.current !== requestedScope) return;
            dispatch({ type: 'received', hint });
        } catch (err) {
            if (scopeRef.current !== requestedScope) return;
            if (controller.signal.aborted) {
                dispatch({ type: 'cancelled' });
                return;
            }
            const res = (err as { response?: { status?: number; data?: { detail?: { code?: string } } } })?.response;
            dispatch({ type: 'failed', rateLimited: res?.status === 429, off: res?.status === 409 && res.data?.detail?.code === 'assistant_off' });
        } finally {
            if (abortRef.current === controller) abortRef.current = null;
        }
    }, [level, state.loading, state.wrongAttempts, scope, taskId, i18n.language]);

    const stateRef = useRef(state);
    const prefsRef = useRef(prefs);
    useEffect(() => { stateRef.current = state; }, [state]);
    useEffect(() => { prefsRef.current = prefs; }, [prefs]);
    useImperativeHandle(ref, () => ({
        reportAnswer: (correct: boolean, answer?: string) => {
            lastAnswerRef.current = correct ? undefined : answer;
            dispatch({ type: 'answered', correct, proactive: prefsRef.current.proactive, now: Date.now() });
        },
        hintsUsed: () => stateRef.current.hints.length,
    }), []);

    const updatePrefs = (next: typeof prefs) => {
        setPrefs(next);
        writeAssistantPrefs(next);
    };

    const lastHint: ExamHint | undefined = state.hints[state.hints.length - 1];
    // Реплика Чубзика: статус, предложение или реакция на ответ. Открытые
    // подсказки показываются отдельным списком и не пропадают после ответа.
    let status: string | null = null;
    if (state.loading) status = t('loading');
    else if (state.error) status = t(state.error === 'rateLimited' ? 'rateLimited' : state.error === 'off' ? 'off' : 'error');
    else if (state.offerVisible) status = t('offer.text');
    else if (state.reaction === 'correct' && solvedInSession > 1) status = t('reactions.session', { count: solvedInSession });
    else if (state.reaction && !(state.reaction === 'open' && state.hints.length)) status = t(`reactions.${state.reaction}`);

    // Текст рендерится из ключа на ТЕКУЩЕМ языке — смена языка не сбрасывает
    // подсказки, а просто переводит их.
    const hintText = (h: ExamHint) =>
        t(`hints.${h.key}` as 'hints.general.l1', { ...h.params, defaultValue: t('hints.general.l1') });

    const animation = animationFor(state);

    if (prefs.minimized) {
        return (
            <div className="mt-5 flex justify-end">
                <button
                    type="button"
                    onClick={() => updatePrefs({ ...prefs, minimized: false })}
                    aria-label={t('expand')}
                    data-testid="assistant-expand"
                    className="inline-flex items-center gap-2 rounded-2xl border-2 border-gray-100 dark:border-gray-700 px-3 py-1.5 text-sm font-bold text-gray-600 dark:text-gray-300 hover:border-brand/40"
                >
                    <Chubzik state="idle" size={28} decorative />
                    {t('name')}
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>
        );
    }

    return (
        <section
            aria-label={t('regionLabel')}
            data-testid="assistant"
            className="mt-5 rounded-3xl border-2 border-gray-100 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/40 p-3 sm:p-4"
        >
            <div className="flex items-start gap-3">
                <Chubzik state={animation} size={64} className="flex-shrink-0 sm:hidden" decorative />
                <Chubzik state={animation} size={88} className="hidden flex-shrink-0 sm:inline-block" decorative />
                <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold uppercase tracking-wide text-gray-400 dark:text-gray-500">
                            {t('name')}
                            {lastHint && !state.loading && (
                                <span className="ml-2 normal-case tracking-normal font-semibold" data-testid="assistant-level">
                                    {t('levelOf', { level: lastHint.level, max: lastHint.max_level })}
                                </span>
                            )}
                        </span>
                        <button
                            type="button"
                            onClick={() => updatePrefs({ ...prefs, minimized: true })}
                            aria-label={t('minimize')}
                            data-testid="assistant-minimize"
                            className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
                        >
                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        </button>
                    </div>
                    {state.hints.length > 0 && (
                        <ol className="mt-1 space-y-1.5" aria-live="polite" data-testid="assistant-hints">
                            {state.hints.map((h) => (
                                <li
                                    key={h.level}
                                    data-testid="assistant-hint"
                                    className={`rounded-2xl border-2 px-3 py-2 text-sm leading-relaxed ${
                                        h === lastHint
                                            ? 'bg-white dark:bg-gray-900 border-brand/30 text-gray-800 dark:text-gray-100'
                                            : 'bg-white/60 dark:bg-gray-900/50 border-gray-100 dark:border-gray-700 text-gray-600 dark:text-gray-300'
                                    }`}
                                >
                                    <span className="sr-only">{t('levelOf', { level: h.level, max: h.max_level })}: </span>
                                    {/* Режим «ai»: основной текст — от модели, подсказка по правилам —
                                        запасной вариант и показывается, только если модель не ответила. */}
                                    {!(h.mode === 'ai' && h.ai_status === 'ok' && h.ai_text) && hintText(h)}
                                    {h.ai_status === 'ok' && h.ai_text && (
                                        // Текст модели — недоверенный: только текстовый узел, без HTML/Markdown.
                                        <span className={h.mode === 'ai' ? 'block' : 'mt-1.5 block border-t border-gray-100 pt-1.5 dark:border-gray-700'} data-testid="assistant-ai-text">
                                            <span className="mr-1.5 text-xs font-bold text-gray-500 dark:text-gray-400">{t('ai.label')}</span>
                                            {h.ai_is_test && (
                                                <span className="mr-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200" data-testid="assistant-ai-test">
                                                    {t('ai.test')}
                                                </span>
                                            )}
                                            <span className="whitespace-pre-line">{h.ai_text}</span>
                                        </span>
                                    )}
                                    {h === lastHint && h.mode && h.mode !== 'deterministic' && h.mode !== 'off'
                                        && (h.ai_status === 'limit' || h.ai_status === 'unavailable' || h.ai_status === 'filtered') && (
                                        <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400" data-testid="assistant-ai-fallback">
                                            {t(`ai.${h.ai_status}`)}
                                        </span>
                                    )}
                                </li>
                            ))}
                        </ol>
                    )}
                    {status && (
                        <p
                            className="mt-1.5 rounded-2xl bg-white dark:bg-gray-900 border-2 border-gray-100 dark:border-gray-700 px-3 py-2 text-sm leading-relaxed text-gray-800 dark:text-gray-100"
                            aria-live="polite"
                            data-testid="assistant-message"
                        >
                            {status}
                        </p>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                        {state.loading && (
                            <button type="button" onClick={() => abortRef.current?.abort()} data-testid="assistant-cancel"
                                className="text-sm font-bold text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 px-2 py-1.5">
                                {t('cancel')}
                            </button>
                        )}
                        {state.offerVisible ? (
                            <>
                                <button type="button" onClick={() => void ask()} data-testid="assistant-offer-yes"
                                    className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-3 py-1.5 focus-visible:ring-brand-light">
                                    {t('offer.yes')}
                                </button>
                                <button type="button" onClick={() => dispatch({ type: 'dismissOffer' })} data-testid="assistant-offer-no"
                                    className="text-sm font-bold text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 px-2 py-1.5">
                                    {t('offer.no')}
                                </button>
                            </>
                        ) : level !== null ? (
                            !state.solved && state.error !== 'off' && (
                                <button
                                    type="button"
                                    onClick={() => void ask()}
                                    disabled={state.loading}
                                    data-testid="assistant-ask"
                                    className="inline-flex items-center gap-1.5 rounded-2xl border-2 border-brand/30 bg-white dark:bg-gray-900 px-3 py-1.5 text-sm font-bold text-brand dark:text-brand-light hover:border-brand disabled:opacity-60"
                                >
                                    <Lightbulb className="h-4 w-4" aria-hidden="true" />
                                    {state.hints.length ? t('askMore') : t('ask')}
                                </button>
                            )
                        ) : (
                            !state.solved && <span className="text-xs text-gray-500 dark:text-gray-400" data-testid="assistant-no-more">{t('noMore')}</span>
                        )}
                        <label className="ml-auto inline-flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                            <input
                                type="checkbox"
                                checked={prefs.proactive}
                                onChange={(e) => updatePrefs({ ...prefs, proactive: e.target.checked })}
                                data-testid="assistant-proactive"
                                className="h-4 w-4 accent-brand"
                            />
                            {t('proactive')}
                        </label>
                    </div>
                </div>
            </div>
        </section>
    );
});

export default ChubzikAssistant;
