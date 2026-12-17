// src/components/admin/learning/LearningOverview.tsx
//
// Верх «Обзора»: что требует действия (а не просто цифры). Каждая строка —
// ссылка туда, где проблему можно исправить. Если всё в порядке, так и
// говорим, и показываем, что ученики учатся даже без настроенных карт.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { errorText, learningAdmin, type LearningOverview as Overview } from '../../../api/learningAdminApi';
import { LoadError, Loading, Notice, Section, Stat } from './ui';
import { useFormatDate } from './helpers';

const LearningOverview = () => {
    const { t } = useTranslation('adminLearning');
    const fmt = useFormatDate();
    const [o, setO] = useState<Overview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(() => {
        setError(null);
        learningAdmin.overview().then(setO).catch((e) => setError(errorText(e, t('overview.loadFailed'))));
    }, [t]);
    useEffect(load, [load]);

    if (error) return <LoadError message={error} onRetry={load} />;
    if (!o) return <Loading />;

    const actions: { key: string; tone: 'bad' | 'warn' | 'info'; text: string; to: string }[] = [
        ...o.assignments.unavailable.map((a) => ({ key: `a${a.id}`, tone: 'bad' as const, to: `/admin/assignments/${a.id}`,
            text: t('overview.assignmentUnavailable', { title: a.title, reason: t(`assignments.problem.${a.problem!.code}` as 'assignments.problem.content_missing', { defaultValue: a.problem!.message }) }) })),
        ...o.maps.problems.map((m) => ({ key: `m${m.id}`, tone: m.live_problems.length ? 'bad' as const : 'warn' as const, to: `/admin/maps/${m.id}`,
            text: m.live_problems.length ? t('overview.mapLiveProblems', { title: m.title }) : t('overview.mapDraftErrors', { title: m.title }) })),
        ...o.games.archived.filter((g) => g.maps || g.assignments).map((g) => ({ key: `g${g.id}`, tone: 'warn' as const, to: '/admin/catalog',
            text: t('overview.archivedGameUsed', { title: g.title, maps: g.maps, assignments: g.assignments }) })),
        ...o.groups.attention.map((g) => ({ key: `gr${g.id}`, tone: 'warn' as const, to: `/admin/groups/${g.id}`,
            text: t('overview.groupAttention', { name: g.name, issues: g.warnings.filter((w) => w.code !== 'no_map').map((w) => t(`groups.warning.${w.code}` as 'groups.warning.no_members', { defaultValue: w.message })).join('; ') }) })),
    ];

    return (
        <div className="space-y-5" data-learning-overview>
            <Section title={t('overview.attention')}>
                {actions.length === 0
                    ? <Notice tone="good" title={t('overview.allGood')} />
                    : (
                        <ul className="space-y-2">
                            {actions.map((a) => (
                                <li key={a.key}>
                                    <Link to={a.to} className={`block rounded-xl border px-4 py-2.5 text-sm hover:underline ${a.tone === 'bad' ? 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100' : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100'}`}>
                                        {a.text}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                {!o.independent_learning.default_map && (
                    <Notice tone="info" title={t('overview.noDefaultMap')} action={<Link to="/admin/maps" className="text-sm font-semibold underline">{t('nav.maps')}</Link>}>
                        {t('overview.noDefaultMapHint')}
                    </Notice>
                )}
            </Section>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Link to="/admin/assignments"><Stat value={o.assignments.active} label={t('overview.activeAssignments')} /></Link>
                <Link to="/admin/assignments"><Stat value={o.assignments.recipients ? `${o.assignments.completed}/${o.assignments.recipients}` : '—'} label={t('overview.completion')} /></Link>
                <Link to="/admin/maps"><Stat value={o.maps.published} label={t('overview.publishedMaps', { drafts: o.maps.drafts })} /></Link>
                <Link to="/admin/students?no_group=1"><Stat value={o.students.without_group} label={t('overview.withoutGroup', { total: o.students.total })} tone={o.students.without_group ? 'warn' : undefined} /></Link>
            </div>
            {o.assignments.due_soon.length > 0 && (
                <Section title={t('overview.dueSoon')}>
                    <ul className="space-y-1 text-sm">
                        {o.assignments.due_soon.map((a) => (
                            <li key={a.id} className="flex justify-between gap-2">
                                <Link className="hover:underline" to={`/admin/assignments/${a.id}`}>{a.title} · {a.target_label}</Link>
                                <span className="whitespace-nowrap text-xs text-gray-500">{fmt(a.due_at)} · {a.completed}/{a.recipients}</span>
                            </li>
                        ))}
                    </ul>
                </Section>
            )}
        </div>
    );
};

export default LearningOverview;
