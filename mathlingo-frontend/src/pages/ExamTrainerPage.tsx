// src/pages/ExamTrainerPage.tsx
//
// Ф3: тренажёр. Один экран — одно задание: условие, поле ответа, проверка,
// разбор. Следующее задание выбирает бэкенд (/api/exam/next): сначала то, что
// ученик не видел, потом то, что не решил.
// Ошибка здесь не наказание: разбор показываем всегда, «неверно» пишем
// нейтрально и сразу даём попробовать это же задание ещё раз
// (project_vision_design — спокойный тон, без вины).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import FeedbackButton from '../features/feedback/FeedbackButton';
import ChubzikAssistant, { type ChubzikAssistantHandle } from '../features/assistant/ChubzikAssistant';
import { useAuth } from '../context/AuthContext';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
    getNextExamTask, submitExamAnswer,
    type ExamAttemptResult, type ExamFilters, type ExamTask,
} from '../api/studentApi';

// Темы банка хранятся по-русски (ExamTask.topic) — для подписи на других
// языках сопоставляем известные темы с ключами перевода. Неизвестная тема
// показывается как есть.
const TOPIC_KEYS: Record<string, 'arithmetic' | 'linear_equation' | 'percent' | 'fractions' | 'rectangle_area' | 'probability' | 'derivative'> = {
    'арифметика': 'arithmetic',
    'линейные уравнения': 'linear_equation',
    'проценты': 'percent',
    'дроби': 'fractions',
    'геометрия': 'rectangle_area',
    'вероятность': 'probability',
    'производная': 'derivative',
};

const ExamTrainerPage = () => {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const { t, i18n } = useTranslation('exam');
    const { user } = useAuth();
    const assistantRef = useRef<ChubzikAssistantHandle>(null);

    const filters: ExamFilters = {
        exam: params.get('exam') ?? undefined,
        track: params.get('track') ?? undefined,
        topic: params.get('topic') ?? undefined,
        task_number: params.get('task_number') ? Number(params.get('task_number')) : undefined,
    };
    const filtersKey = params.toString();

    const [task, setTask] = useState<ExamTask | null>(null);
    const [answer, setAnswer] = useState('');
    const [result, setResult] = useState<ExamAttemptResult | null>(null);
    const [loading, setLoading] = useState(true);
    const [checking, setChecking] = useState(false);
    const [empty, setEmpty] = useState(false);
    // Ключ перевода ошибки: текст рендерится на текущем языке.
    const [error, setError] = useState<'loadFailed' | 'checkFailed' | null>(null);
    const [startedAt, setStartedAt] = useState(Date.now());
    const [solvedNow, setSolvedNow] = useState(0);

    const loadNext = useCallback(async () => {
        setLoading(true);
        setError(null);
        setResult(null);
        setAnswer('');
        try {
            setTask(await getNextExamTask(filters));
            setStartedAt(Date.now());
        } catch (err: unknown) {
            const status = (err as { response?: { status?: number } })?.response?.status;
            if (status === 404) setEmpty(true);
            else setError('loadFailed');
        } finally {
            setLoading(false);
        }
        // filters — производные от строки запроса; пересобираем только при её смене.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filtersKey]);

    useEffect(() => {
        void loadNext();
    }, [loadNext]);

    const check = async () => {
        if (!task || !answer.trim() || checking) return;
        setChecking(true);
        setError(null);
        try {
            const res = await submitExamAnswer(task.id, answer, Date.now() - startedAt, assistantRef.current?.hintsUsed() ?? 0);
            setResult(res);
            assistantRef.current?.reportAnswer(res.correct, answer);
            if (res.correct) setSolvedNow((n) => n + 1);
        } catch {
            setError('checkFailed');
        } finally {
            setChecking(false);
        }
    };

    const retry = () => {
        setResult(null);
        setAnswer('');
        setStartedAt(Date.now());
    };

    // Navbar рендерит App.tsx глобально; он fixed — отсюда mt-16.
    return (
        <div className="min-h-screen bg-white dark:bg-gray-900">
            <main className="max-w-3xl mx-auto px-4 sm:px-6 py-8 mt-16">
                <div className="flex items-center justify-between gap-4">
                    <button
                        type="button"
                        onClick={() => navigate('/exam')}
                        className="text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand dark:hover:text-brand-light transition-colors"
                    >
                        {t('backToCourse')}
                    </button>
                    {solvedNow > 0 && (
                        <span className="text-sm text-gray-500 dark:text-gray-400">
                            {t('solvedNow')} <span className="font-extrabold text-feather-shade dark:text-feather">{solvedNow}</span>
                        </span>
                    )}
                </div>

                {loading && <p className="mt-8 text-sm text-gray-500 dark:text-gray-400">{t('loading')}</p>}

                {empty && (
                    <div className="mt-8 card-soft p-6 text-center">
                        <p className="text-sm text-gray-600 dark:text-gray-300">
                            {t('empty')}
                        </p>
                        <button
                            type="button"
                            onClick={() => navigate('/exam')}
                            className="btn-3d mt-4 bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-4 py-2.5 focus-visible:ring-brand-light"
                        >
                            {t('toCourse')}
                        </button>
                    </div>
                )}

                {task && !loading && (
                    <div className="mt-6 card-soft p-5 sm:p-6">
                        <div className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wide">
                            {task.exam.toUpperCase()}
                            {task.track && ` · ${t(task.track === 'base' ? 'track.base' : 'track.profile')}`}
                            {task.task_number !== null && ` · ${t('taskNumber', { number: task.task_number })}`}
                            {task.topic && ` · ${TOPIC_KEYS[task.topic.toLowerCase()] ? t(`topics.${TOPIC_KEYS[task.topic.toLowerCase()]}`) : task.topic}`}
                        </div>
                        {/* Условие — содержимое банка (на русском), не перевод интерфейса. */}
                        <p className="mt-3 text-lg text-gray-900 dark:text-white" lang="ru">{task.statement}</p>
                        {!i18n.language.startsWith('ru') && (
                            <p className="mt-1 text-xs text-gray-400 dark:text-gray-500" data-testid="exam-content-notice">{t('contentNotice')}</p>
                        )}

                        <div className="mt-5 flex flex-col sm:flex-row gap-3">
                            <input
                                type="text"
                                value={answer}
                                onChange={(e) => setAnswer(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && !result && void check()}
                                disabled={result !== null}
                                placeholder={t('answerPlaceholder')}
                                aria-label={t('answerLabel')}
                                inputMode="text"
                                data-testid="exam-answer"
                                className="flex-1 h-11 px-4 rounded-2xl border-2 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder:text-gray-400 disabled:opacity-60 focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                            />
                            {result === null ? (
                                <button
                                    type="button"
                                    onClick={() => void check()}
                                    disabled={!answer.trim() || checking}
                                    data-testid="exam-check"
                                    className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-5 py-2.5 disabled:opacity-50 focus-visible:ring-brand-light"
                                >
                                    {checking ? t('checking') : t('check')}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => void loadNext()}
                                    data-testid="exam-next"
                                    className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-5 py-2.5 focus-visible:ring-brand-light"
                                >
                                    {t('next')}
                                </button>
                            )}
                        </div>

                        <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">{t('decimalHint')}</p>
                        {error && <p className="mt-3 text-sm font-semibold text-cardinal dark:text-red-400">{t(error)}</p>}

                        {result && (
                            <div
                                data-testid="exam-result"
                                className={`mt-5 p-4 rounded-2xl border-2 animate-pop-in ${
                                    result.correct
                                        ? 'border-feather/30 bg-feather/5 dark:bg-feather/10'
                                        : 'border-bee/40 bg-bee/5 dark:bg-bee/10'
                                }`}
                            >
                                <div className="text-sm font-extrabold text-gray-900 dark:text-white">
                                    {result.correct ? `✅ ${t('correct')}` : t('incorrect', { answer: result.correct_answer })}
                                </div>
                                {result.solution && (
                                    <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{result.solution}</p>
                                )}
                                {!result.correct && (
                                    <button
                                        type="button"
                                        onClick={retry}
                                        data-testid="exam-retry"
                                        className="mt-3 text-sm font-bold text-brand dark:text-brand-light hover:underline"
                                    >
                                        {t('retry')}
                                    </button>
                                )}
                            </div>
                        )}

                        {/* Помощник — под полем ответа, ничего не перекрывает.
                            Состояние подсказок привязано к заданию и аккаунту. */}
                        <ChubzikAssistant
                            ref={assistantRef}
                            taskId={task.id}
                            userId={user?.id ?? null}
                            solvedInSession={solvedNow}
                        />
                        <div className="mt-3 flex justify-end">
                            <FeedbackButton refType="exam_task" refId={task.id} />
                        </div>
                    </div>
                )}
            </main>
        </div>
    );
};

export default ExamTrainerPage;
