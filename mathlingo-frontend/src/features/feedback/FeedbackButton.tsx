// src/features/feedback/FeedbackButton.tsx
//
// «Сообщить об ошибке»: категория и текст. Вместе с сообщением уходит только
// безопасный контекст (страница без query, язык, тема, тип устройства) —
// сервер дополнительно фильтрует его по белому списку и вычищает из текста
// e-mail и похожие на токены строки. Скрытое поле website — ловушка для ботов.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Flag } from 'lucide-react';
import { sendFeedback, type FeedbackCategory } from '../../api/platformApi';

const CATEGORIES: FeedbackCategory[] = ['math_error', 'bad_hint', 'game_error', 'technical', 'ui', 'translation', 'suggestion'];

function safeContext(locale: string): Record<string, string> {
    const w = typeof window !== 'undefined' ? window : undefined;
    const width = w?.innerWidth ?? 1024;
    return {
        page: w?.location.pathname ?? '/',
        locale,
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        device: width < 640 ? 'mobile' : width < 1024 ? 'tablet' : 'desktop',
    };
}

interface Props { refType?: string; refId?: string | number; defaultCategory?: FeedbackCategory }

export default function FeedbackButton({ refType, refId, defaultCategory = 'math_error' }: Props) {
    const { t, i18n } = useTranslation('studentPlatform');
    const [open, setOpen] = useState(false);
    const [category, setCategory] = useState<FeedbackCategory>(defaultCategory);
    const [message, setMessage] = useState('');
    const [website, setWebsite] = useState('');
    const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error' | 'limit'>('idle');
    const dialogRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        dialogRef.current?.querySelector<HTMLElement>('select, textarea')?.focus();
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open]);

    const submit = async () => {
        if (message.trim().length < 3) return;
        setState('sending');
        try {
            await sendFeedback({
                category, message: message.trim(), website: website || undefined,
                ref_type: refType, ref_id: refId !== undefined ? String(refId) : undefined,
                context: safeContext(i18n.language),
            });
            setState('sent');
            setMessage('');
        } catch (err) {
            const status = (err as { response?: { status?: number } })?.response?.status;
            setState(status === 429 ? 'limit' : 'error');
        }
    };

    return (
        <>
            <button type="button" onClick={() => { setOpen(true); setState('idle'); }} data-testid="feedback-open"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200">
                <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                {t('feedback.open')}
            </button>
            {open && (
                <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={() => setOpen(false)}>
                    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="feedback-title" data-testid="feedback-dialog"
                        onClick={(e) => e.stopPropagation()}
                        className="w-full max-w-md space-y-3 rounded-3xl bg-white p-5 shadow-xl dark:bg-gray-900">
                        <h2 id="feedback-title" className="text-lg font-extrabold text-gray-900 dark:text-white">{t('feedback.title')}</h2>
                        {state === 'sent' ? (
                            <p className="text-sm text-gray-700 dark:text-gray-200" role="status" data-testid="feedback-sent">{t('feedback.sent')}</p>
                        ) : (
                            <>
                                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300" htmlFor="feedback-category">{t('feedback.category')}</label>
                                <select id="feedback-category" value={category} onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                                    className="w-full rounded-xl border-2 border-gray-200 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white">
                                    {CATEGORIES.map((c) => <option key={c} value={c}>{t(`feedback.cat.${c}`)}</option>)}
                                </select>
                                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300" htmlFor="feedback-message">{t('feedback.message')}</label>
                                <textarea id="feedback-message" rows={4} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)}
                                    data-testid="feedback-message"
                                    className="w-full rounded-xl border-2 border-gray-200 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" />
                                <p className="text-xs text-gray-500 dark:text-gray-400">{t('feedback.privacy')}</p>
                                {/* Ловушка для ботов: скрыта от людей и экранных дикторов. */}
                                <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)}
                                    tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 opacity-0" />
                                {state === 'error' && <p className="text-sm text-cardinal" role="alert">{t('feedback.error')}</p>}
                                {state === 'limit' && <p className="text-sm text-cardinal" role="alert">{t('feedback.limit')}</p>}
                            </>
                        )}
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setOpen(false)} className="px-3 py-2 text-sm font-bold text-gray-500 hover:text-gray-700 dark:text-gray-400">
                                {state === 'sent' ? t('feedback.close') : t('feedback.cancel')}
                            </button>
                            {state !== 'sent' && (
                                <button type="button" onClick={() => void submit()} disabled={message.trim().length < 3 || state === 'sending'}
                                    data-testid="feedback-send"
                                    className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-4 py-2 disabled:opacity-60">
                                    {state === 'sending' ? t('feedback.sending') : t('feedback.send')}
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
