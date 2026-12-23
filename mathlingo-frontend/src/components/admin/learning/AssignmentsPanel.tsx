// src/components/admin/learning/AssignmentsPanel.tsx
//
// Назначения: кому, что, срок, сколько выполнили, проблемы (игру сняли,
// карту архивировали). Отзыв назначения не удаляет выполненное учениками.
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminHasRole } from '../../../utils/auth';
import { errorText, learningAdmin, type AssignmentDetail, type AssignmentSummary } from '../../../api/learningAdminApi';
import { Badge, Btn, Empty, LoadError, Loading, Modal, Notice, PageHeader, Section, Table, Td } from './ui';
import { selectCls, useFormatDate } from './helpers';
import AssignmentDialog from './AssignmentDialog';

export const AssignmentRows = ({ items }: { items: AssignmentSummary[] }) => {
    const { t } = useTranslation('adminLearning');
    const fmt = useFormatDate();
    return (
        <Table head={[t('assignments.col.assignment'), t('assignments.col.target'), t('assignments.col.progress'), t('assignments.due'), t('common.status')]}>
            {items.map((a) => (
                <tr key={a.id} data-assignment-row={a.id}>
                    <Td>
                        <Link to={`/admin/assignments/${a.id}`} className="font-semibold text-gray-900 hover:underline dark:text-white">{a.title}</Link>
                        <div className="text-xs text-gray-500">{t(`assignments.content.${a.content_type}`)}{a.map_version ? ` · v${a.map_version}` : ''}</div>
                    </Td>
                    <Td>{a.target_label}</Td>
                    <Td className="whitespace-nowrap">{a.completed} / {a.recipients}</Td>
                    <Td className="whitespace-nowrap text-xs">{fmt(a.due_at)}</Td>
                    <Td>
                        {a.status === 'withdrawn' ? <Badge>{t('assignments.status.withdrawn')}</Badge>
                            : a.problem ? <Badge tone="bad" title={a.problem.message}>{t(`assignments.problem.${a.problem.code}` as 'assignments.problem.content_missing', { defaultValue: a.problem.message })}</Badge>
                            : <Badge tone="good">{t('assignments.status.active')}</Badge>}
                    </Td>
                </tr>
            ))}
        </Table>
    );
};

export const AssignmentsPanel = () => {
    const { t } = useTranslation('adminLearning');
    const canManage = adminHasRole('superadmin', 'teacher');
    const [items, setItems] = useState<AssignmentSummary[] | null>(null);
    const [status, setStatus] = useState<'active' | 'withdrawn' | ''>('active');
    const [error, setError] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [flash, setFlash] = useState<string | null>(null);

    const load = useCallback(() => {
        setError(null);
        learningAdmin.assignments(status ? { status } : {}).then(setItems).catch((e) => setError(errorText(e, t('assignments.loadFailed'))));
    }, [status, t]);
    useEffect(load, [load]);

    return (
        <div className="space-y-5 p-4 sm:p-6">
            <PageHeader title={t('assignments.title')} subtitle={t('assignments.subtitle')}
                        actions={canManage && <Btn variant="primary" onClick={() => setCreating(true)}>{t('assignments.new')}</Btn>} />
            {flash && <Notice tone="good" title={flash} action={<Btn small variant="ghost" onClick={() => setFlash(null)}>{t('common.close')}</Btn>} />}
            <select aria-label={t('common.status')} className={`${selectCls} sm:w-60`} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="active">{t('assignments.status.active')}</option>
                <option value="withdrawn">{t('assignments.status.withdrawn')}</option>
                <option value="">{t('common.allStatuses')}</option>
            </select>
            {error ? <LoadError message={error} onRetry={load} /> : !items ? <Loading /> : items.length === 0 ? (
                <Empty title={t('assignments.empty')} hint={t('assignments.emptyHint')}
                       action={canManage && <Btn variant="primary" onClick={() => setCreating(true)}>{t('assignments.new')}</Btn>} />
            ) : <AssignmentRows items={items} />}
            {creating && <AssignmentDialog onClose={() => setCreating(false)} onCreated={() => { setCreating(false); setFlash(t('assignments.created')); load(); }} />}
        </div>
    );
};

export const AssignmentDetailPanel = () => {
    const { t } = useTranslation('adminLearning');
    const fmt = useFormatDate();
    const { assignmentId } = useParams<{ assignmentId: string }>();
    const canManage = adminHasRole('superadmin', 'teacher');
    const [a, setA] = useState<AssignmentDetail | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [confirm, setConfirm] = useState(false);

    const load = useCallback(() => {
        setError(null);
        learningAdmin.assignment(Number(assignmentId)).then(setA).catch((e) => setError(errorText(e, t('assignments.loadFailed'))));
    }, [assignmentId, t]);
    useEffect(load, [load]);

    const withdraw = async () => {
        setConfirm(false);
        try {
            await learningAdmin.withdrawAssignment(Number(assignmentId));
            load();
        } catch (e) {
            setError(errorText(e, t('common.saveFailed')));
        }
    };

    if (error && !a) return <div className="p-6"><LoadError message={error} onRetry={load} /></div>;
    if (!a) return <div className="p-6"><Loading /></div>;

    return (
        <div className="space-y-6 p-4 sm:p-6">
            <div className="text-sm"><Link to="/admin/assignments" className="text-gray-500 hover:underline">← {t('assignments.title')}</Link></div>
            <PageHeader title={a.title}
                        subtitle={<>{a.target_label} · {t(`assignments.content.${a.content_type}`)}{a.map_version ? ` v${a.map_version}` : ''} · {t('assignments.due')}: {fmt(a.due_at)}</>}
                        actions={canManage && a.status === 'active' && <Btn variant="danger" onClick={() => setConfirm(true)}>{t('assignments.withdraw')}</Btn>} />
            {error && <Notice tone="bad" title={error} />}
            {a.status === 'withdrawn' && <Notice tone="neutral" title={t('assignments.withdrawnAt', { date: fmt(a.withdrawn_at, true) })} />}
            {a.problem && <Notice tone="bad" title={t(`assignments.problem.${a.problem.code}` as 'assignments.problem.content_missing', { defaultValue: a.problem.message })}>{t('assignments.problemHint')}</Notice>}
            {a.note && <p className="text-sm text-gray-700 dark:text-gray-300">{a.note}</p>}
            <Section title={t('assignments.studentsTitle', { done: a.completed, total: a.recipients })}>
                {a.students.length === 0 ? <Empty title={t('assignments.noRecipients')} /> : (
                    <Table head={[t('students.col.student'), t('assignments.col.progress'), t('common.status'), t('assignments.col.completedAt')]}>
                        {a.students.map((s) => (
                            <tr key={s.id}>
                                <Td><Link className="font-semibold hover:underline" to={`/admin/students/${s.id}`}>{s.username}</Link></Td>
                                <Td>{s.progress.done_count} / {s.progress.total_count}</Td>
                                <Td><Badge tone={s.progress.status === 'completed' ? 'good' : s.progress.status === 'unavailable' ? 'bad' : 'neutral'}>{t(`assignments.studentStatus.${s.progress.status}`)}</Badge></Td>
                                <Td className="text-xs">{fmt(s.progress.completed_at, true)}</Td>
                            </tr>
                        ))}
                    </Table>
                )}
            </Section>
            {confirm && (
                <Modal title={t('assignments.withdrawTitle')} onClose={() => setConfirm(false)}
                       footer={<><Btn onClick={() => setConfirm(false)}>{t('common.cancel')}</Btn><Btn variant="danger" onClick={withdraw}>{t('assignments.withdraw')}</Btn></>}>
                    <p className="text-sm text-gray-700 dark:text-gray-300">{t('assignments.withdrawExplain', { count: a.recipients })}</p>
                </Modal>
            )}
        </div>
    );
};
