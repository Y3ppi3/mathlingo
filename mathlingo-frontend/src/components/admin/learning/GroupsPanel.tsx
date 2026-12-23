// src/components/admin/learning/GroupsPanel.tsx
//
// Группы учеников: список с предупреждениями и карточка группы (состав,
// назначения, перевод учеников). Ученик состоит не более чем в одной группе;
// перевод из другой группы требует явного подтверждения. Выполненное по
// назначениям прежней группы остаётся в истории ученика.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminHasRole } from '../../../utils/auth';
import {
    errorCode, errorText, learningAdmin, type GroupDetail, type GroupSummary, type StudentListItem,
} from '../../../api/learningAdminApi';
import { Badge, Btn, Empty, Field, LoadError, Loading, Modal, Notice, PageHeader, Section, Table, Td } from './ui';
import { inputCls } from './helpers';
import AssignmentDialog from './AssignmentDialog';
import { AssignmentRows } from './AssignmentsPanel';

const GroupForm = ({ initial, onClose, onSaved }: { initial?: GroupSummary; onClose: () => void; onSaved: (g: GroupSummary) => void }) => {
    const { t } = useTranslation('adminLearning');
    const [name, setName] = useState(initial?.name ?? '');
    const [description, setDescription] = useState(initial?.description ?? '');
    const [error, setError] = useState<string | null>(null);
    const submit = async () => {
        if (!name.trim()) { setError(t('groups.nameRequired')); return; }
        try {
            onSaved(initial ? await learningAdmin.updateGroup(initial.id, name.trim(), description) : await learningAdmin.createGroup(name.trim(), description));
        } catch (e) {
            setError(errorText(e, t('common.saveFailed')));
        }
    };
    return (
        <Modal title={initial ? t('groups.edit') : t('groups.new')} onClose={onClose}
               footer={<><Btn onClick={onClose}>{t('common.cancel')}</Btn><Btn variant="primary" onClick={submit}>{t('common.save')}</Btn></>}>
            {error && <Notice tone="bad" title={error} />}
            <Field label={t('groups.name')}>{(id) => <input id={id} className={inputCls} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <Field label={t('groups.description')}>{(id) => <textarea id={id} className={inputCls} rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        </Modal>
    );
};

export const GroupsPanel = () => {
    const { t } = useTranslation('adminLearning');
    const navigate = useNavigate();
    const canManage = adminHasRole('superadmin', 'teacher');
    const [groups, setGroups] = useState<GroupSummary[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [showArchived, setShowArchived] = useState(false);

    const load = useCallback(() => {
        setError(null);
        learningAdmin.groups().then(setGroups).catch((e) => setError(errorText(e, t('groups.loadFailed'))));
    }, [t]);
    useEffect(load, [load]);

    if (error) return <div className="p-6"><LoadError message={error} onRetry={load} /></div>;
    if (!groups) return <div className="p-6"><Loading /></div>;
    const visible = groups.filter((g) => showArchived || !g.archived);

    return (
        <div className="space-y-5 p-4 sm:p-6">
            <PageHeader title={t('groups.title')} subtitle={t('groups.subtitle')}
                        actions={canManage && <Btn variant="primary" onClick={() => setCreating(true)}>{t('groups.new')}</Btn>} />
            <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> {t('groups.showArchived')}
            </label>
            {visible.length === 0 ? (
                <Empty title={t('groups.empty')} hint={t('groups.emptyHint')} action={canManage && <Btn variant="primary" onClick={() => setCreating(true)}>{t('groups.new')}</Btn>} />
            ) : (
                <Table label={t('groups.title')} head={[t('groups.name'), t('groups.col.members'), t('groups.col.map'), t('groups.col.assignments'), t('groups.col.attention')]}>
                    {visible.map((g) => (
                        <tr key={g.id} data-group-row={g.id}>
                            <Td>
                                <Link to={`/admin/groups/${g.id}`} className="font-semibold text-gray-900 hover:underline dark:text-white">{g.name}</Link>
                                {g.archived && <span className="ml-2"><Badge>{t('common.archived')}</Badge></span>}
                            </Td>
                            <Td>{g.member_count}</Td>
                            <Td>{g.map ? g.map.title : <span className="text-gray-500">{t('groups.noMap')}</span>}</Td>
                            <Td>{g.active_assignments}</Td>
                            <Td>
                                <span className="flex flex-wrap gap-1">
                                    {g.warnings.filter((w) => w.code !== 'no_map').map((w, i) => (
                                        <Badge key={i} tone="warn" title={w.message}>{t(`groups.warning.${w.code}` as 'groups.warning.no_members', { defaultValue: w.message })}</Badge>
                                    ))}
                                </span>
                            </Td>
                        </tr>
                    ))}
                </Table>
            )}
            {creating && <GroupForm onClose={() => setCreating(false)} onSaved={(g) => { setCreating(false); navigate(`/admin/groups/${g.id}`); }} />}
        </div>
    );
};

export const GroupDetailPanel = () => {
    const { t } = useTranslation('adminLearning');
    const { groupId } = useParams<{ groupId: string }>();
    const canManage = adminHasRole('superadmin', 'teacher');
    const [group, setGroup] = useState<GroupDetail | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [flash, setFlash] = useState<string | null>(null);
    const [editing, setEditing] = useState(false);
    const [adding, setAdding] = useState(false);
    const [assigning, setAssigning] = useState(false);
    const [q, setQ] = useState('');
    const [candidates, setCandidates] = useState<StudentListItem[]>([]);
    const [picked, setPicked] = useState<Set<number>>(new Set());
    const [conflict, setConflict] = useState<{ user_id: number; username: string; group: string }[] | null>(null);

    const load = useCallback(() => {
        setError(null);
        learningAdmin.group(Number(groupId)).then(setGroup).catch((e) => setError(errorText(e, t('groups.loadFailed'))));
    }, [groupId, t]);
    useEffect(load, [load]);

    useEffect(() => {
        if (!adding) return;
        const timer = setTimeout(() => {
            learningAdmin.students({ q: q || undefined, page_size: 30 }).then((r) => setCandidates(r.items)).catch(() => undefined);
        }, 250);
        return () => clearTimeout(timer);
    }, [q, adding]);

    const addMembers = async (move: boolean) => {
        try {
            setGroup(await learningAdmin.updateMembers(Number(groupId), { add: [...picked], move }));
            setFlash(t('groups.membersAdded', { count: picked.size }));
            setAdding(false); setPicked(new Set()); setConflict(null);
        } catch (e) {
            if (errorCode(e) === 'in_other_group') {
                const detail = (e as { response: { data: { detail: { conflicts: { user_id: number; username: string; group: string }[] } } } }).response.data.detail;
                setConflict(detail.conflicts ?? []);
            } else setError(errorText(e, t('common.saveFailed')));
        }
    };

    const removeMember = async (userId: number) => {
        try {
            setGroup(await learningAdmin.updateMembers(Number(groupId), { remove: [userId] }));
        } catch (e) {
            setError(errorText(e, t('common.saveFailed')));
        }
    };

    const toggleArchive = async () => {
        if (!group) return;
        try {
            await (group.archived ? learningAdmin.restoreGroup(group.id) : learningAdmin.archiveGroup(group.id));
            load();
        } catch (e) {
            setError(errorText(e, t('common.saveFailed')));
        }
    };

    if (error && !group) return <div className="p-6"><LoadError message={error} onRetry={load} /></div>;
    if (!group) return <div className="p-6"><Loading /></div>;

    return (
        <div className="space-y-6 p-4 sm:p-6">
            <div className="text-sm"><Link to="/admin/groups" className="text-gray-500 hover:underline">← {t('groups.title')}</Link></div>
            <PageHeader title={group.name} subtitle={group.description || t('groups.members', { count: group.member_count })}
                        actions={canManage && <>
                            <Btn onClick={() => setEditing(true)}>{t('common.edit')}</Btn>
                            {!group.archived && <Btn variant="primary" onClick={() => setAssigning(true)}>{t('games.assign')}</Btn>}
                            <Btn variant={group.archived ? 'secondary' : 'danger'} onClick={toggleArchive}>{group.archived ? t('common.restore') : t('common.archive')}</Btn>
                        </>} />
            {flash && <Notice tone="good" title={flash} action={<Btn small variant="ghost" onClick={() => setFlash(null)}>{t('common.close')}</Btn>} />}
            {error && <Notice tone="bad" title={error} />}
            {group.warnings.map((w, i) => (
                <Notice key={i} tone={w.code === 'no_map' ? 'info' : 'warn'} title={t(`groups.warning.${w.code}` as 'groups.warning.no_members', { defaultValue: w.message })} />
            ))}

            <Section title={t('groups.membersTitle', { count: group.members.length })}
                     actions={canManage && !group.archived && <Btn small onClick={() => setAdding(true)}>{t('groups.addMembers')}</Btn>}>
                {group.members.length === 0 ? <Empty title={t('groups.noMembers')} /> : (
                    <Table head={[t('students.col.student'), t('common.level'), t('groups.col.assignmentsDone'), '']}>
                        {group.members.map((m) => (
                            <tr key={m.id}>
                                <Td><Link className="font-semibold hover:underline" to={`/admin/students/${m.id}`}>{m.username}</Link><div className="text-xs text-gray-500">{m.email}</div></Td>
                                <Td>{m.level ? t(`level.${m.level}`) : '—'}</Td>
                                <Td>{m.assignments_done} / {m.assignments_total}</Td>
                                <Td className="text-right">{canManage && <Btn small variant="ghost" onClick={() => removeMember(m.id)}>{t('groups.removeMember')}</Btn>}</Td>
                            </tr>
                        ))}
                    </Table>
                )}
            </Section>

            <Section title={t('assignments.title')}>
                {group.assignments.length === 0 ? <p className="text-sm text-gray-500">{t('groups.noAssignments')}</p> : <AssignmentRows items={group.assignments} />}
            </Section>

            {editing && <GroupForm initial={group} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
            {assigning && <AssignmentDialog initial={{ target_type: 'group', target_id: group.id }} onClose={() => setAssigning(false)}
                                            onCreated={() => { setAssigning(false); setFlash(t('assignments.created')); load(); }} />}
            {adding && (
                <Modal title={t('groups.addMembers')} onClose={() => { setAdding(false); setConflict(null); }} wide
                       footer={<>
                           <Btn onClick={() => { setAdding(false); setConflict(null); }}>{t('common.cancel')}</Btn>
                           {conflict ? <Btn variant="primary" onClick={() => addMembers(true)}>{t('groups.confirmMove')}</Btn>
                               : <Btn variant="primary" disabled={picked.size === 0} onClick={() => addMembers(false)}>{t('groups.addSelected', { count: picked.size })}</Btn>}
                       </>}>
                    {conflict ? (
                        <Notice tone="warn" title={t('groups.moveTitle')}>
                            <ul className="mt-1 list-disc pl-5">{conflict.map((c) => <li key={c.user_id}>{t('groups.moveItem', { name: c.username, group: c.group })}</li>)}</ul>
                            <p className="mt-2">{t('groups.moveExplain')}</p>
                        </Notice>
                    ) : (
                        <>
                            <input aria-label={t('common.search')} placeholder={t('students.searchPlaceholder')} className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} />
                            <ul className="max-h-72 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                                {candidates.filter((c) => c.group?.id !== group.id).map((c) => (
                                    <li key={c.id}>
                                        <label className="flex items-center gap-2 px-3 py-2 text-sm">
                                            <input type="checkbox" checked={picked.has(c.id)} onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} />
                                            <span className="flex-1">{c.username} <span className="text-xs text-gray-500">{c.email}</span></span>
                                            {c.group && <Badge tone="warn">{c.group.name}</Badge>}
                                        </label>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </Modal>
            )}
        </div>
    );
};
