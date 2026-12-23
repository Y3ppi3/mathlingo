// src/components/learning/MyLearning.tsx
//
// «Мой маршрут» и «Задания» в каталоге игр (docs/LEARNING_ARCHITECTURE.md).
// Маршрут есть всегда: карта ученика → карта группы → карта по умолчанию →
// автоматический по уровню → весь каталог. Если что-то не загрузилось,
// блок говорит об этом и не мешает каталогу ниже — игры работают без карт.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
    getLearningRoute, getMyAssignments, type LearningRoute, type LearningStage, type MyAssignment,
} from '../../api/studentApi';
import { buildGameLink } from '../../utils/gameLink';
import { withAssignment } from '../../games/learningContext';
import { topicPath } from '../../features/assignments/topicPath';

const STATUS_CLS: Record<LearningStage['status'], string> = {
    done: 'border-feather/40 bg-feather/10 text-feather-shade dark:text-feather',
    available: 'border-brand/40 bg-white dark:bg-gray-800 text-gray-900 dark:text-white hover:border-brand',
    locked: 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 text-gray-400 dark:text-gray-500',
    unavailable: 'border-dashed border-gray-300 dark:border-gray-600 text-gray-400 dark:text-gray-500',
};

const stageHref = (stage: LearningStage, assignmentId?: number | null) => {
    if (stage.content.type === 'topic') return topicPath(stage);
    if (!stage.game) return null;
    const path = buildGameLink(stage.game);
    return assignmentId ? withAssignment(path, assignmentId, stage.key) : path;
};

function StageChip({ stage, assignmentId, titles }: { stage: LearningStage; assignmentId?: number | null; titles: Record<string, string> }) {
    const { t } = useTranslation('learning');
    const href = stage.status === 'available' || stage.status === 'done' ? stageHref(stage, assignmentId) : null;
    const status = stage.status === 'locked'
        ? t('route.requires', { stages: stage.requires.map((k) => titles[k] ?? k).join(', ') })
        : t(`route.status.${stage.status}`);
    // Названия этапов темы — из интерфейса, а не из ответа сервера.
    const topic = stage.content.type === 'topic';
    const title = topic ? t(`pilot.step.${stage.key as 'practice'}`) : stage.title;
    const reason = stage.content.type === 'topic' && stage.content.retry && stage.status !== 'done'
        ? `${status} · ${t('pilot.again')}` : status;
    const body = (
        <>
            <span aria-hidden="true" className="text-xl">{stage.game?.icon ?? '•'}</span>
            <span className="min-w-0">
                <span className="block truncate text-sm font-bold">{title}</span>
                <span className="block truncate text-xs opacity-80">{reason}</span>
            </span>
            {stage.status === 'done' && <span aria-hidden="true" className="ml-auto">✓</span>}
        </>
    );
    const cls = `flex items-center gap-2.5 rounded-2xl border-2 px-3 py-2.5 transition-colors ${STATUS_CLS[stage.status]}`;
    return href
        ? <Link to={href} className={cls} data-stage-status={stage.status}>{body}</Link>
        : <div className={cls} data-stage-status={stage.status} aria-disabled="true">{body}</div>;
}

const AssignmentCard = ({ a }: { a: MyAssignment }) => {
    const { t, i18n } = useTranslation('learning');
    const titles = Object.fromEntries(a.stages.map((s) => [
        s.key, s.content.type === 'topic' ? t(`pilot.step.${s.key as 'practice'}`) : s.title]));
    const due = a.due_at ? new Date(`${a.due_at}${a.due_at.endsWith('Z') ? '' : 'Z'}`).toLocaleDateString(i18n.language) : null;
    return (
        <article className="rounded-3xl border-2 border-gray-100 dark:border-gray-700 p-4 space-y-3" data-assignment-status={a.status}>
            <header className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-extrabold text-gray-900 dark:text-white">{a.title}</h3>
                <span className="text-xs font-bold text-gray-500 dark:text-gray-400">
                    {t(`assignments.status.${a.status}`)} · {t('assignments.progress', { done: a.done_count, total: a.total_count })}
                    {due && <> · {t('assignments.due', { date: due })}</>}
                </span>
            </header>
            {a.teacher && <p className="text-sm text-gray-500 dark:text-gray-400">{t('assignments.teacher', { name: a.teacher })}</p>}
            {a.note && <p className="text-sm text-gray-600 dark:text-gray-300">{a.note}</p>}
            {a.state === 'failed' && a.status === 'active' && <p className="text-sm text-amber-700 dark:text-amber-300">{t('assignments.failed')}</p>}
            {a.problem && (
                <p className="rounded-xl bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
                    {t(`assignments.problem.${a.problem.code}` as 'assignments.problem.content_missing', { defaultValue: a.problem.message })}
                </p>
            )}
            {a.status !== 'withdrawn' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {a.stages.map((s) => <StageChip key={s.key} stage={s} assignmentId={a.status === 'active' || a.status === 'unavailable' ? a.id : null} titles={titles} />)}
                </div>
            )}
        </article>
    );
};

const MyLearning = () => {
    const { t } = useTranslation('learning');
    const [route, setRoute] = useState<LearningRoute | null>(null);
    const [assignments, setAssignments] = useState<MyAssignment[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [expanded, setExpanded] = useState(false);

    useEffect(() => {
        let alive = true;
        Promise.all([getLearningRoute(), getMyAssignments()])
            .then(([r, a]) => { if (alive) { setRoute(r); setAssignments(a); } })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, []);

    if (failed) {
        return <p className="mb-6 rounded-2xl bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm text-gray-600 dark:text-gray-300" role="status">{t('route.error')}</p>;
    }
    if (!route || !assignments) return null;

    const open = assignments.filter((a) => a.status === 'active' || a.status === 'unavailable');
    // Задание-карта уже показано маршрутом — отдельной карточкой его не дублируем.
    const cards = open.filter((a) => a.id !== route.assignment_id);
    const titles = Object.fromEntries(route.stages.map((s) => [s.key, s.title]));
    const done = route.stages.filter((s) => s.status === 'done').length;
    const LIMIT = 6;
    const stages = expanded ? route.stages : route.stages.slice(0, LIMIT);

    return (
        <div className="mb-8 space-y-6" data-route-source={route.source}>
            {cards.length > 0 && (
                <section aria-labelledby="my-assignments">
                    <h2 id="my-assignments" className="mb-3 text-sm font-extrabold uppercase tracking-wide text-gray-500 dark:text-gray-400">{t('assignments.title')}</h2>
                    <div className="space-y-3">{cards.map((a) => <AssignmentCard key={a.id} a={a} />)}</div>
                </section>
            )}

            <section aria-labelledby="my-route" className="rounded-3xl border-2 border-indigo-100 dark:border-indigo-500/30 p-4 space-y-3">
                <header className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 id="my-route" className="font-extrabold text-gray-900 dark:text-white">
                        {t('route.title')}{route.map ? `: ${route.map.title}` : ''}
                    </h2>
                    <span className="text-xs font-bold text-gray-500 dark:text-gray-400">
                        {t(`route.source.${route.source}`)} · {t('route.progress', { done, total: route.stages.length })}
                    </span>
                </header>
                {route.warnings.map((w) => (
                    <p key={w.code + (w.assignment_id ?? '')} className="rounded-xl bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
                        {t(`route.warning.${w.code}` as 'route.warning.assigned_map_missing', { defaultValue: w.message })}
                    </p>
                ))}
                {(route.source === 'auto' || route.source === 'catalog') && (
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t('route.autoNote')}</p>
                )}
                {route.stages.length === 0 ? (
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t('route.empty')}</p>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {stages.map((s) => <StageChip key={s.key} stage={s} assignmentId={route.assignment_id} titles={titles} />)}
                    </div>
                )}
                {route.stages.length > LIMIT && (
                    <button type="button" onClick={() => setExpanded((v) => !v)} className="text-sm font-bold text-indigo-600 dark:text-indigo-400 hover:underline">
                        {expanded ? t('route.collapse') : t('route.showAll', { count: route.stages.length })}
                    </button>
                )}
            </section>
        </div>
    );
};

export default MyLearning;
