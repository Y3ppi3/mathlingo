// src/features/assistant/LessonAssistant.tsx
//
// Чубзик в практике (ВКР-09): подсказка до ответа и разбор ошибки после
// неверного. К модели обращаемся только по нажатию, отдельным запросом: проверка
// ответа и переход дальше его не ждут. Текст модели выводится только как текст.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import { askLessonAI, type AssistantAction, type LessonAIReply } from '../../api/studentApi';
import Chubzik from '../../components/mascot/Chubzik';
import type { LessonSnapshot } from '../lessonTime/useLessonTime';

type State = { kind: 'idle' } | { kind: 'loading' } | { kind: 'reply'; reply: LessonAIReply };

const BUTTON = 'min-h-11 rounded-2xl border-2 border-gray-200 px-4 text-sm font-bold text-gray-700 hover:border-brand dark:border-gray-600 dark:text-gray-200';
const failed = (status: LessonAIReply['status']): State => ({ kind: 'reply', reply: { status, text: null, is_test: false } });

export default function LessonAssistant({ taskId, action, answer, visit, onHint }: {
    taskId: number;
    action: AssistantAction;
    /** Отправленный неверный ответ — для разбора ошибки. */
    answer: string;
    visit: () => LessonSnapshot | null;
    onHint: () => void;
}) {
    const { t, i18n } = useTranslation('learning');
    const [state, setState] = useState<State>({ kind: 'idle' });
    const request = useRef<AbortController | null>(null);
    useEffect(() => () => request.current?.abort(), []);

    const ask = async () => {
        const controller = new AbortController();
        request.current = controller;
        setState({ kind: 'loading' });
        try {
            const reply = await askLessonAI({
                action, task_id: taskId, locale: i18n.language, ...(action === 'mistake' && { answer }), ...visit(),
            }, controller.signal);
            if (controller.signal.aborted) return;
            setState({ kind: 'reply', reply });
            if (action === 'hint' && reply.status === 'ok') onHint();
        } catch (error) {
            if (controller.signal.aborted) return;
            setState(failed(axios.isAxiosError(error) && error.response?.status === 429 ? 'limit' : 'unavailable'));
        }
    };

    const reply = state.kind === 'reply' ? state.reply : null;

    return (
        <section className="mt-4 flex gap-3 rounded-2xl border-2 border-indigo-100 bg-white px-4 py-3 dark:border-indigo-500/30 dark:bg-gray-800"
            data-testid="lesson-assistant" data-action={action}>
            <Chubzik emotion="neutral" motion="idle" still decorative size={44} className="flex-shrink-0" />
            <div className="min-w-0 flex-1 space-y-2" aria-live="polite">
                {state.kind === 'loading' ? (
                    <div className="flex flex-wrap items-center gap-3">
                        <p className="text-sm text-gray-600 dark:text-gray-300">{t('assistant.thinking')}</p>
                        <button type="button" className={BUTTON} onClick={() => { request.current?.abort(); setState({ kind: 'idle' }); }}>
                            {t('assistant.stop')}
                        </button>
                    </div>
                ) : (
                    <>
                        {reply && (reply.status === 'ok' ? (
                            <div data-testid="lesson-assistant-reply">
                                <p className="text-xs font-bold text-gray-500 dark:text-gray-400">
                                    {t('assistant.label')}{reply.is_test && ` · ${t('assistant.test')}`}
                                </p>
                                <p className="whitespace-pre-line break-words text-sm text-gray-800 dark:text-gray-100">{reply.text}</p>
                            </div>
                        ) : (
                            <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="lesson-assistant-problem">
                                {t(`assistant.${reply.status}`)}
                            </p>
                        ))}
                        {reply?.status !== 'ok' && reply?.status !== 'limit' && (
                            <button type="button" className={BUTTON} onClick={() => void ask()}>
                                {t(reply ? 'assistant.again' : `assistant.${action}`)}
                            </button>
                        )}
                    </>
                )}
            </div>
        </section>
    );
}
