// src/components/learning/PilotSet.tsx
//
// Практика и повторная проверка учебного пилота.
// Практика: перед первым заданием — исследование (если оно есть у навыка); после
// ответа — разбор; повторить можно, но повтор не идёт в освоение (это решает
// сервер). Повторная проверка: без исследования, разбора и оценок до конца, без
// пересдачи. Каждый ответ сохраняется сразу, поэтому после
// перезагрузки работа продолжается с первого задания без ответа.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import {
    fetchTaskGroup, getPilot, submitTaskAnswer, type AssistantAction, type PilotSkill, type PilotStep,
} from '../../api/studentApi';
import LessonAssistant from '../../features/assistant/LessonAssistant';
import { FeatureUnavailable } from '../../features/flags/FeatureGate';
import RestrictedAssistantNote from '../../features/assistant/RestrictedAssistantNote';
import { useLessonTime } from '../../features/lessonTime/useLessonTime';
import { sanitizeHtml } from '../../utils/sanitizeHtml';
import LimitExplorer from './LimitExplorer';
import SeriesExplorer from './SeriesExplorer';

type Mode = Exclude<PilotStep, 'diagnostic'>;
const ORDER: PilotStep[] = ['diagnostic', 'practice', 'recheck'];

interface SetTask {
    id: number;
    title: string;
    content: string;
    options?: string[] | null;
    answer_type: 'single_answer' | 'multiple_choice';
}

type View =
    | { kind: 'loading' | 'error' | 'missing' | 'off' }
    | { kind: 'locked'; first: PilotStep; skill: PilotSkill }
    | { kind: 'summary'; skill: PilotSkill }
    | { kind: 'tasks'; skill: PilotSkill; tasks: SetTask[]; index: number };

const PAGE = 'mx-auto max-w-2xl px-4 pb-10 pt-24';
const PRIMARY = 'btn-3d bg-brand px-5 py-2.5 text-white disabled:opacity-50';
const SECONDARY = 'btn-3d border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 px-5 py-2.5 text-gray-700 dark:text-gray-200';

export default function PilotSet({ mode }: { mode: Mode }) {
    const { t } = useTranslation('learning');
    const skillId = Number(useParams<{ skillId: string }>().skillId);
    const [view, setView] = useState<View>({ kind: 'loading' });
    // План онбординга может вести сразу на проверку: практика не нужна по диагностике.
    const params = useSearchParams()[0];
    const skipPractice = params.get('skip') === 'practice';
    // Пересдача после несданной проверки: задания те же, засчитывается новый круг.
    const retry = params.get('retry') === '1';
    const [answer, setAnswer] = useState('');
    const [verdict, setVerdict] = useState<{ correct: boolean; explanation: string | null } | null>(null);
    const [repeated, setRepeated] = useState(false);
    const [exploring, setExploring] = useState(true);
    const [sending, setSending] = useState(false);
    const [sendFailed, setSendFailed] = useState(false);
    const [actions, setActions] = useState<AssistantAction[]>([]);
    // Была ли подсказка к текущему заданию: уходит в попытку вместе с ответом.
    const [hinted, setHinted] = useState(false);
    const startedAt = useRef(Date.now());
    const request = useRef(0);
    // Только пока на экране задания: исследование, ответ и разбор входят, итоги — нет.
    const lessonVisit = useLessonTime(skillId, mode, view.kind === 'tasks');

    const reset = () => {
        setAnswer('');
        setVerdict(null);
        setSendFailed(false);
        startedAt.current = Date.now();
    };

    const load = useCallback(async () => {
        const mine = ++request.current;
        const show = (next: View) => { if (mine === request.current) setView(next); };
        try {
            const overview = await getPilot();
            if (mine === request.current) setActions(overview.assistant ?? []);
            const skill = overview.skills.find((s) => s.skill_id === skillId);
            if (!skill) return show({ kind: 'missing' });
            const repeat = retry ? skill.retry : null;
            const set = repeat ? repeat[mode] : skill[mode];
            // Проверка в новом круге открывается после практики; до этого виден прошлый результат.
            if (set.done || (repeat && mode === 'recheck' && !repeat.practice.done)) return show({ kind: 'summary', skill });
            const skipped = skipPractice && mode === 'recheck' && skill.next === 'practice';
            if (!repeat && skill.next && !skipped && ORDER.indexOf(skill.next) < ORDER.indexOf(mode)) {
                return show({ kind: 'locked', first: skill.next, skill });
            }
            const group = await fetchTaskGroup(set.group_id);
            const answered = new Set(set.answered_task_ids);
            const tasks: SetTask[] = group.tasks;
            const index = tasks.findIndex((task) => !answered.has(task.id));
            startedAt.current = Date.now();
            show(index < 0 ? { kind: 'error' } : { kind: 'tasks', skill, tasks, index });
        } catch (error) {
            const off = axios.isAxiosError(error) && error.response?.data?.detail?.code === 'feature_disabled';
            show({ kind: off ? 'off' : 'error' });
        }
    }, [skillId, mode, skipPractice, retry]);

    useEffect(() => {
        setView({ kind: 'loading' });
        setRepeated(false);
        setHinted(false);
        setExploring(true);
        reset();
        void load();
    }, [load]);

    if (view.kind === 'off') return <FeatureUnavailable />;

    const home = <Link to="/dashboard" className={SECONDARY}>{t('pilot.toDashboard')}</Link>;

    if (view.kind !== 'tasks') {
        const skill = view.kind === 'summary' ? view.skill : null;
        const repeat = skill && retry ? skill.retry : null;
        const passed = skill?.recheck.passed === true || skill?.retry?.recheck.passed === true;
        const failed = Boolean(skill?.retry) && !passed;
        // Что показать в итоге: результат этого круга, а пока проверка не начата — прошлый.
        const result = !skill ? null : !repeat ? skill[mode]
            : mode === 'recheck' && !repeat.recheck.done ? repeat.previous : repeat[mode];
        const base = skill ? `/subject/${skill.subject_id}/skill/${skill.skill_id}` : '';
        const toCheck = skill && mode === 'practice' && (repeat ? !repeat.recheck.done : skill.next === 'recheck');
        return (
            <main className={`${PAGE} text-center`} data-testid={`pilot-${view.kind}`}>
                {view.kind === 'loading' && <p role="status" className="text-gray-500 dark:text-gray-400">{t('pilot.loading')}</p>}
                {view.kind === 'error' && <p role="alert" className="mb-6 text-gray-600 dark:text-gray-300">{t('pilot.loadError')}</p>}
                {view.kind === 'missing' && <p className="mb-6 text-gray-600 dark:text-gray-300">{t('pilot.missing')}</p>}
                {view.kind === 'locked' && (
                    <p className="mb-6 text-gray-600 dark:text-gray-300">{t('pilot.firstDo', { step: t(`pilot.step.${view.first}`) })}</p>
                )}
                {skill && result && (
                    <>
                        <h1 className="mb-2 text-2xl font-extrabold text-gray-900 dark:text-white">{t(`pilot.finished.${mode}`)}</h1>
                        <p className="mb-6 text-gray-600 dark:text-gray-300" data-testid="pilot-score">
                            {t('pilot.firstTry', { correct: result.correct ?? 0, total: result.total })}
                        </p>
                        {mode === 'recheck' && skill.recheck.passed != null && (
                            <p className="-mt-4 mb-6 font-bold text-gray-900 dark:text-white" data-testid="pilot-transfer" data-passed={passed}>
                                {t(!passed ? 'pilot.notPassed' : skill.recheck.passed ? 'pilot.passed' : 'pilot.passedRetry')}
                            </p>
                        )}
                        {failed && mode === 'recheck' && (
                            <p className="-mt-4 mb-6 text-sm text-gray-600 dark:text-gray-300" data-testid="pilot-retry-hint">{t('pilot.retryHint')}</p>
                        )}
                    </>
                )}
                {view.kind !== 'loading' && (
                    <div className="flex flex-wrap justify-center gap-3">
                        {toCheck && (
                            <Link to={`${base}/recheck${repeat ? '?retry=1' : ''}`} className={PRIMARY}>
                                {t('pilot.toRecheck')}
                            </Link>
                        )}
                        {failed && !toCheck && (
                            <Link to={`${base}/practice?retry=1`} className={PRIMARY} data-testid="pilot-retry">
                                {t('pilot.retryPractice')}
                            </Link>
                        )}
                        {home}
                    </div>
                )}
            </main>
        );
    }

    const task = view.tasks[view.index];
    // Помощник — только в практике: до ответа подсказка, после неверного — разбор.
    // Разбор ошибки называет ответ, поэтому только там, где его уже показал разбор задания.
    const help: AssistantAction | null = mode !== 'practice' ? null
        : !verdict ? 'hint' : !verdict.correct && verdict.explanation ? 'mistake' : null;
    const last = view.index === view.tasks.length - 1;
    const choices = task.answer_type === 'multiple_choice' ? task.options : null;

    // Исследование — только в практике; повторная проверка проходится без него.
    const kind = mode === 'practice' ? view.skill.meta?.explorer : undefined;
    const Explorer = kind && { limits: LimitExplorer, series: SeriesExplorer }[kind];
    // Перед первым заданием исследование открыто вместо него, дальше — по кнопке рядом.
    const explorerOpen = Boolean(Explorer) && exploring;

    const advance = () => {
        reset();
        setRepeated(false);
        setHinted(false);
        setExploring(false);
        if (!last) {
            setView({ ...view, index: view.index + 1 });
            return;
        }
        setView({ kind: 'loading' });
        void load();
    };

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        if (sending || verdict || !answer.trim()) return;
        setSending(true);
        setSendFailed(false);
        try {
            const result = await submitTaskAnswer(task.id, answer, Date.now() - startedAt.current, hinted ? 1 : 0);
            if (mode === 'recheck') advance();
            else setVerdict({ correct: result.isCorrect, explanation: result.feedback ?? null });
        } catch {
            setSendFailed(true);
        } finally {
            setSending(false);
        }
    };

    return (
        <main className={PAGE} data-testid={`pilot-${mode}`} data-task-id={task.id}>
            <p className="text-sm font-bold text-gray-500 dark:text-gray-400">{view.skill.name} · {t(`pilot.step.${mode}`)}
                {retry && view.skill.retry && ` · ${t('pilot.again')}`}</p>
            <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">{t('pilot.question', { current: view.index + 1, total: view.tasks.length })}</p>
            {mode === 'recheck' && <RestrictedAssistantNote className="mb-4" />}

            {Explorer && !explorerOpen && (
                <button type="button" data-testid="explorer-open" className={`${SECONDARY} mb-4 min-h-11`} onClick={() => setExploring(true)}>
                    {t('pilot.explore')}
                </button>
            )}
            {Explorer && (
                <div hidden={!explorerOpen} className="card-soft mb-4 p-4" data-testid="pilot-explorer">
                    <Explorer onDone={() => setExploring(false)} doneLabel={t('pilot.toTask')} skipLabel={t('pilot.skipExplore')}
                        footerClass="bottom-0 bg-white dark:bg-gray-800" />
                </div>
            )}

            <form onSubmit={submit} className="card-soft space-y-4 p-5" hidden={explorerOpen && view.index === 0}>
                <h1 className="text-lg font-extrabold text-gray-900 dark:text-white">{task.title}</h1>
                <div className="text-gray-800 dark:text-gray-100" dangerouslySetInnerHTML={{ __html: sanitizeHtml(task.content) }} />

                {choices ? (
                    <fieldset className="space-y-2" disabled={sending || verdict !== null}>
                        <legend className="sr-only">{t('pilot.choose')}</legend>
                        {choices.map((option, index) => (
                            <label key={index} className={`flex cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-3 text-gray-900 dark:text-white ${
                                answer === String(index) ? 'border-brand bg-brand/10' : 'border-gray-200 dark:border-gray-700'}`}>
                                <input type="radio" name="answer" value={index} checked={answer === String(index)}
                                    onChange={() => setAnswer(String(index))} />
                                <span dangerouslySetInnerHTML={{ __html: sanitizeHtml(option) }} />
                            </label>
                        ))}
                    </fieldset>
                ) : (
                    <input type="text" inputMode="numeric" autoComplete="off" value={answer} aria-label={t('pilot.answerLabel')}
                        placeholder={t('pilot.answerLabel')} disabled={sending || verdict !== null}
                        onChange={(e) => setAnswer(e.target.value)}
                        className="w-full rounded-2xl border-2 border-gray-200 bg-white p-3 text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white" />
                )}

                {repeated && !verdict && <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="pilot-repeat">{t('pilot.repeatNote')}</p>}
                {sendFailed && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t('pilot.sendError')}</p>}

                {verdict ? (
                    <div className="space-y-3">
                        <div role="status" data-testid="pilot-verdict" data-correct={verdict.correct}
                            className={`rounded-2xl px-4 py-3 text-sm ${verdict.correct
                                ? 'bg-green-50 text-green-800 dark:bg-green-500/10 dark:text-green-300'
                                : 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300'}`}>
                            <p className="font-extrabold">{verdict.correct ? t('pilot.correct') : t('pilot.wrong')}</p>
                            {verdict.explanation && <p className="mt-1">{verdict.explanation}</p>}
                        </div>
                        <div className="flex flex-wrap gap-3">
                            {!verdict.correct && (
                                <button type="button" className={SECONDARY} onClick={() => { reset(); setRepeated(true); }}>{t('pilot.retry')}</button>
                            )}
                            <button type="button" className={PRIMARY} onClick={advance}>{last ? t('pilot.finish') : t('pilot.next')}</button>
                        </div>
                    </div>
                ) : (
                    <button type="submit" className={PRIMARY} disabled={sending || !answer.trim()}>
                        {sending ? t('pilot.sending') : t('pilot.answer')}
                    </button>
                )}
            </form>

            {help && actions.includes(help) && !(explorerOpen && view.index === 0) && (
                // Новый ключ — новое задание: запоздавший ответ прошлого не покажется.
                <LessonAssistant key={`${task.id}:${help}`} taskId={task.id} action={help} answer={answer} visit={lessonVisit}
                    onHint={() => setHinted(true)} />
            )}
        </main>
    );
}
