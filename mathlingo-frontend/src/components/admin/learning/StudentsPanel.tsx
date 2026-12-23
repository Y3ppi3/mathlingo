// src/components/admin/learning/StudentsPanel.tsx
//
// «Ученики» с учебной стороны: поиск и фильтры на сервере, группа, последняя
// активность, профиль. Управление учётными записями (блокировка, удаление)
// осталось в «Администрирование → Учётные записи».
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminHasRole } from '../../../utils/auth';
import {
    errorText, learningAdmin, type GroupSummary, type StudentFilters, type StudentListItem, type StudentProfile,
} from '../../../api/learningAdminApi';
import { Badge, Btn, Empty, LoadError, Loading, Notice, PageHeader, Section, Stat, Table, Td } from './ui';
import { inputCls, selectCls, useFormatDate } from './helpers';
import AssignmentDialog from './AssignmentDialog';

const PAGE = 25;

export const StudentsPanel = () => {
    const { t } = useTranslation('adminLearning');
    const fmt = useFormatDate();
    const [params] = useSearchParams();
    // Ссылки из «Обзора» (например, «ученики без группы») открывают список уже отфильтрованным.
    const [filters, setFilters] = useState<StudentFilters>(() => ({
        page: 1, page_size: PAGE,
        no_group: params.get('no_group') === '1' || undefined,
        group_id: params.get('group') ? Number(params.get('group')) : undefined,
    }));
    const [q, setQ] = useState('');
    const [groups, setGroups] = useState<GroupSummary[]>([]);
    const [data, setData] = useState<{ items: StudentListItem[]; total: number } | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => { learningAdmin.groups().then(setGroups).catch(() => undefined); }, []);
    useEffect(() => {
        const timer = setTimeout(() => setFilters((f) => ({ ...f, q: q.trim() || undefined, page: 1 })), 300);
        return () => clearTimeout(timer);
    }, [q]);
    const load = useCallback(() => {
        setError(null);
        learningAdmin.students(filters).then(setData).catch((e) => setError(errorText(e, t('students.loadFailed'))));
    }, [filters, t]);
    useEffect(load, [load]);

    const groupValue = filters.no_group ? 'none' : filters.group_id ? String(filters.group_id) : '';
    const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;

    return (
        <div className="space-y-5 p-4 sm:p-6">
            <PageHeader title={t('students.title')} subtitle={data ? t('students.subtitle', { count: data.total }) : undefined}
                        actions={adminHasRole('superadmin') && <Link to="/admin/accounts"><Btn>{t('students.accounts')}</Btn></Link>} />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <input aria-label={t('common.search')} placeholder={t('students.searchPlaceholder')} className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} />
                <select aria-label={t('students.group')} className={selectCls} value={groupValue}
                        onChange={(e) => setFilters((f) => ({ ...f, page: 1, group_id: e.target.value && e.target.value !== 'none' ? Number(e.target.value) : undefined, no_group: e.target.value === 'none' || undefined }))}>
                    <option value="">{t('students.anyGroup')}</option>
                    <option value="none">{t('students.noGroup')}</option>
                    {groups.filter((g) => !g.archived).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
                <select aria-label={t('common.level')} className={selectCls} value={filters.level ?? ''} onChange={(e) => setFilters((f) => ({ ...f, page: 1, level: e.target.value || undefined }))}>
                    <option value="">{t('common.allLevels')}</option>
                    {(['school', 'student', 'advanced'] as const).map((l) => <option key={l} value={l}>{t(`level.${l}`)}</option>)}
                    <option value="none">{t('level.unset')}</option>
                </select>
                <select aria-label={t('common.status')} className={selectCls} value={filters.status ?? ''} onChange={(e) => setFilters((f) => ({ ...f, page: 1, status: (e.target.value || undefined) as StudentFilters['status'] }))}>
                    <option value="">{t('common.allStatuses')}</option>
                    <option value="active">{t('students.active')}</option>
                    <option value="inactive">{t('students.inactive')}</option>
                </select>
            </div>
            {error ? <LoadError message={error} onRetry={load} /> : !data ? <Loading /> : data.items.length === 0 ? <Empty title={t('students.empty')} /> : (
                <>
                    <Table label={t('students.title')} head={[t('students.col.student'), t('students.group'), t('common.level'), t('students.col.lastActivity'), t('common.status')]}>
                        {data.items.map((s) => (
                            <tr key={s.id} data-student-row={s.id}>
                                <Td><Link to={`/admin/students/${s.id}`} className="font-semibold text-gray-900 hover:underline dark:text-white">{s.username}</Link><div className="text-xs text-gray-500">{s.email}</div></Td>
                                <Td>{s.group ? <Link className="hover:underline" to={`/admin/groups/${s.group.id}`}>{s.group.name}</Link> : <span className="text-gray-500">—</span>}</Td>
                                <Td>{s.level ? t(`level.${s.level}`) : <span className="text-gray-500">{t('level.unset')}</span>}</Td>
                                <Td className="whitespace-nowrap text-xs">{s.last_activity ? fmt(s.last_activity) : t('students.noActivity')}</Td>
                                <Td><Badge tone={s.is_active ? 'good' : 'neutral'}>{s.is_active ? t('students.active') : t('students.inactive')}</Badge></Td>
                            </tr>
                        ))}
                    </Table>
                    {pages > 1 && (
                        <div className="flex items-center justify-end gap-2 text-sm">
                            <Btn small disabled={(filters.page ?? 1) <= 1} onClick={() => setFilters((f) => ({ ...f, page: (f.page ?? 1) - 1 }))}>←</Btn>
                            <span>{t('common.page', { page: filters.page ?? 1, pages })}</span>
                            <Btn small disabled={(filters.page ?? 1) >= pages} onClick={() => setFilters((f) => ({ ...f, page: (f.page ?? 1) + 1 }))}>→</Btn>
                        </div>
                    )}
                </>
            )}
        </div>
    );
};

const ATTEMPT_KINDS = ['task', 'diagnostic', 'exam', 'game'] as const;

export const StudentProfilePanel = () => {
    const { t } = useTranslation('adminLearning');
    const fmt = useFormatDate();
    const { studentId } = useParams<{ studentId: string }>();
    const canManage = adminHasRole('superadmin', 'teacher');
    const [p, setP] = useState<StudentProfile | null>(null);
    const [groups, setGroups] = useState<GroupSummary[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [flash, setFlash] = useState<string | null>(null);
    const [assigning, setAssigning] = useState(false);

    const load = useCallback(() => {
        setError(null);
        learningAdmin.student(Number(studentId)).then(setP).catch((e) => setError(errorText(e, t('students.loadFailed'))));
    }, [studentId, t]);
    useEffect(load, [load]);
    useEffect(() => { learningAdmin.groups().then(setGroups).catch(() => undefined); }, []);

    const changeGroup = async (value: string) => {
        if (!p) return;
        if (p.group && value !== String(p.group.id) && !window.confirm(t('students.moveConfirm', { group: p.group.name }))) return;
        try {
            await learningAdmin.setStudentGroup(p.student.id, value ? Number(value) : null);
            setFlash(t('students.groupChanged'));
            load();
        } catch (e) {
            setError(errorText(e, t('common.saveFailed')));
        }
    };

    if (error && !p) return <div className="p-6"><LoadError message={error} onRetry={load} /></div>;
    if (!p) return <div className="p-6"><Loading /></div>;
    const s = p.student;

    return (
        <div className="space-y-6 p-4 sm:p-6">
            <div className="text-sm"><Link to="/admin/students" className="text-gray-500 hover:underline">← {t('students.title')}</Link></div>
            <PageHeader title={s.username}
                        subtitle={<>{s.email} · {s.level ? t(`level.${s.level}`) : t('level.unset')} · {t('students.registered', { date: fmt(s.created_at) })}{!s.is_active && <> · <Badge>{t('students.inactive')}</Badge></>}</>}
                        actions={canManage && <Btn variant="primary" onClick={() => setAssigning(true)}>{t('games.assign')}</Btn>} />
            {flash && <Notice tone="good" title={flash} action={<Btn small variant="ghost" onClick={() => setFlash(null)}>{t('common.close')}</Btn>} />}
            {error && <Notice tone="bad" title={error} />}
            {!p.has_activity && <Notice tone="neutral" title={t('students.noActivityTitle')}>{t('students.noActivityHint')}</Notice>}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Section title={t('students.group')}>
                    {canManage ? (
                        <select aria-label={t('students.group')} className={selectCls} value={p.group ? String(p.group.id) : ''} onChange={(e) => changeGroup(e.target.value)}>
                            <option value="">{t('students.noGroup')}</option>
                            {groups.filter((g) => !g.archived || g.id === p.group?.id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                        </select>
                    ) : <p className="text-sm">{p.group?.name ?? t('students.noGroup')}</p>}
                    <p className="text-xs text-gray-500 dark:text-gray-400">{t('students.groupHint')}</p>
                </Section>
                <Section title={t('students.route')}>
                    <p className="text-sm text-gray-700 dark:text-gray-300">
                        {t(`routeSource.${p.route.source}`)}{p.route.map ? `: ${p.route.map.title} (v${p.route.map.version})` : ''} · {t('students.routeProgress', { done: p.route.done, total: p.route.total })}
                    </p>
                    {p.route.warnings.map((w, i) => <Notice key={i} tone="warn" title={t(`routeWarning.${w.code}` as 'routeWarning.assigned_map_missing', { defaultValue: w.message })} />)}
                </Section>
            </div>

            <Section title={t('students.attempts')}>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {ATTEMPT_KINDS.map((k) => {
                        const a = p.attempts[k];
                        return <Stat key={k} value={a ? `${a.correct}/${a.total}` : '—'} label={t(`students.attemptKind.${k}`)} />;
                    })}
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t('students.attemptsHint')}</p>
            </Section>

            <Section title={t('assignments.title')}>
                {p.assignments.length === 0 ? <p className="text-sm text-gray-500">{t('students.noAssignments')}</p> : (
                    <Table head={[t('assignments.col.assignment'), t('assignments.col.progress'), t('common.status')]}>
                        {p.assignments.map((a) => (
                            <tr key={a.id}>
                                <Td><Link className="font-semibold hover:underline" to={`/admin/assignments/${a.id}`}>{a.title}</Link>{a.former && <span className="ml-2"><Badge>{t('students.former')}</Badge></span>}</Td>
                                <Td>{a.done_count} / {a.total_count}</Td>
                                <Td><Badge tone={a.status === 'completed' ? 'good' : a.status === 'unavailable' ? 'bad' : 'neutral'}>{t(`assignments.studentStatus.${a.status}`)}</Badge></Td>
                            </tr>
                        ))}
                    </Table>
                )}
            </Section>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <Section title={t('students.games')}>
                    {p.games.length === 0 ? <p className="text-sm text-gray-500">{t('students.noGames')}</p> : (
                        <Table head={[t('games.col.game'), t('students.levelsDone'), t('students.stars'), t('students.col.lastActivity')]}>
                            {p.games.map((g) => (
                                <tr key={g.game_id}><Td>{g.title}</Td><Td>{g.levels_completed}</Td><Td>{g.stars}</Td><Td className="text-xs">{fmt(g.last_at)}</Td></tr>
                            ))}
                        </Table>
                    )}
                </Section>
                <Section title={t('students.skills')}>
                    {p.skills.length === 0 ? <p className="text-sm text-gray-500">{t('students.noSkills')}</p> : (
                        <ul className="space-y-1 text-sm">
                            {p.skills.map((k) => (
                                <li key={k.skill_id} className="flex justify-between gap-2">
                                    <span>{k.name}</span>
                                    <span className="text-xs text-gray-600 dark:text-gray-300">
                                        {t(`mastery.${k.level}` as 'mastery.basic', { defaultValue: k.level })} · {t('students.confidence', { value: k.confidence, n: k.sample_size })}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Section>
            </div>

            <Section title={t('students.recent')}>
                {p.recent.length === 0 ? <p className="text-sm text-gray-500">{t('students.noActivity')}</p> : (
                    <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-700">
                        {p.recent.map((r, i) => (
                            <li key={i} className="flex items-center justify-between gap-2 py-1.5">
                                <span>{r.label}</span>
                                <span className="flex items-center gap-2 text-xs text-gray-500">
                                    {r.is_correct !== undefined && <Badge tone={r.is_correct ? 'good' : 'neutral'}>{r.is_correct ? t('students.correct') : t('students.incorrect')}</Badge>}
                                    {r.stars !== undefined && <span>{'★'.repeat(r.stars) || '☆'}</span>}
                                    {fmt(r.at, true)}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </Section>
            {assigning && <AssignmentDialog initial={{ target_type: 'user', target_id: s.id }} onClose={() => setAssigning(false)}
                                            onCreated={() => { setAssigning(false); setFlash(t('assignments.created')); load(); }} />}
        </div>
    );
};
