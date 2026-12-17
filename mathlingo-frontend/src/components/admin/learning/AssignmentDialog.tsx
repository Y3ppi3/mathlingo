// src/components/admin/learning/AssignmentDialog.tsx
//
// Создание назначения: кому (ученик или группа) и что (игра или
// опубликованная карта). Повторное активное назначение сервер отклоняет
// (409 duplicate) — показываем это как понятную ошибку, а не дубль.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    errorCode, errorText, learningAdmin, type AdminGame, type AssignmentPayload, type GroupSummary, type MapSummary, type StudentListItem,
} from '../../../api/learningAdminApi';
import { Btn, Field, Modal, Notice } from './ui';
import { inputCls, selectCls } from './helpers';

interface Props {
    initial?: Partial<AssignmentPayload>;
    onClose: () => void;
    onCreated: () => void;
}

const AssignmentDialog = ({ initial = {}, onClose, onCreated }: Props) => {
    const { t } = useTranslation('adminLearning');
    const [targetType, setTargetType] = useState<'user' | 'group'>(initial.target_type ?? 'group');
    const [targetId, setTargetId] = useState<number | ''>(initial.target_id ?? '');
    const [contentType, setContentType] = useState<'game' | 'map'>(initial.content_type ?? 'game');
    const [contentId, setContentId] = useState(initial.content_id ?? '');
    const [title, setTitle] = useState('');
    const [note, setNote] = useState('');
    const [due, setDue] = useState('');
    const [games, setGames] = useState<AdminGame[]>([]);
    const [maps, setMaps] = useState<MapSummary[]>([]);
    const [groups, setGroups] = useState<GroupSummary[]>([]);
    const [studentQ, setStudentQ] = useState('');
    const [students, setStudents] = useState<StudentListItem[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        learningAdmin.games().then((g) => setGames(g.filter((x) => x.status === 'published'))).catch(() => undefined);
        learningAdmin.maps().then((m) => setMaps(m.filter((x) => x.status === 'published'))).catch(() => undefined);
        learningAdmin.groups().then((g) => setGroups(g.filter((x) => !x.archived))).catch(() => undefined);
    }, []);

    useEffect(() => {
        if (targetType !== 'user') return;
        const timer = setTimeout(() => {
            learningAdmin.students({ q: studentQ || undefined, page_size: 20 }).then((r) => setStudents(r.items)).catch(() => undefined);
        }, 250);
        return () => clearTimeout(timer);
    }, [studentQ, targetType]);

    const submit = async () => {
        if (targetId === '' || !contentId) {
            setError(t('assignments.fillRequired'));
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await learningAdmin.createAssignment({
                target_type: targetType, target_id: Number(targetId), content_type: contentType, content_id: contentId,
                title: title.trim() || undefined, note: note.trim() || undefined,
                due_at: due ? new Date(`${due}T23:59:00`).toISOString() : null,
            });
            onCreated();
        } catch (e) {
            setError(errorCode(e) === 'duplicate' ? t('assignments.duplicate') : errorText(e, t('common.saveFailed')));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Modal title={t('assignments.new')} onClose={onClose} wide
               footer={<><Btn onClick={onClose}>{t('common.cancel')}</Btn><Btn variant="primary" disabled={busy} onClick={submit}>{t('assignments.create')}</Btn></>}>
            {error && <Notice tone="bad" title={error} />}
            <fieldset className="space-y-2">
                <legend className="text-sm font-semibold text-gray-800 dark:text-gray-200">{t('assignments.who')}</legend>
                <div className="flex gap-4 text-sm">
                    {(['group', 'user'] as const).map((v) => (
                        <label key={v} className="flex items-center gap-1.5">
                            <input type="radio" name="target_type" checked={targetType === v} onChange={() => { setTargetType(v); setTargetId(''); }} />
                            {t(`assignments.target.${v}`)}
                        </label>
                    ))}
                </div>
                {targetType === 'group' ? (
                    groups.length === 0
                        ? <Notice tone="neutral" title={t('assignments.noGroups')} />
                        : <select aria-label={t('assignments.target.group')} className={selectCls} value={targetId} onChange={(e) => setTargetId(e.target.value ? Number(e.target.value) : '')}>
                            <option value="">{t('common.choose')}</option>
                            {groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({t('groups.members', { count: g.member_count })})</option>)}
                        </select>
                ) : (
                    <div className="space-y-2">
                        <input aria-label={t('common.search')} placeholder={t('students.searchPlaceholder')} className={inputCls} value={studentQ} onChange={(e) => setStudentQ(e.target.value)} />
                        <select aria-label={t('assignments.target.user')} className={selectCls} size={Math.min(6, Math.max(2, students.length))} value={targetId} onChange={(e) => setTargetId(e.target.value ? Number(e.target.value) : '')}>
                            {students.map((s) => <option key={s.id} value={s.id}>{s.username} — {s.email}</option>)}
                        </select>
                    </div>
                )}
            </fieldset>

            <fieldset className="space-y-2">
                <legend className="text-sm font-semibold text-gray-800 dark:text-gray-200">{t('assignments.what')}</legend>
                <div className="flex gap-4 text-sm">
                    {(['game', 'map'] as const).map((v) => (
                        <label key={v} className="flex items-center gap-1.5">
                            <input type="radio" name="content_type" checked={contentType === v} onChange={() => { setContentType(v); setContentId(''); }} />
                            {t(`assignments.content.${v}`)}
                        </label>
                    ))}
                </div>
                {contentType === 'game' ? (
                    <select aria-label={t('assignments.content.game')} className={selectCls} value={contentId} onChange={(e) => setContentId(e.target.value)}>
                        <option value="">{t('common.choose')}</option>
                        {games.map((g) => <option key={g.id} value={g.id}>{g.icon} {g.title}</option>)}
                    </select>
                ) : maps.length === 0 ? <Notice tone="neutral" title={t('assignments.noPublishedMaps')} /> : (
                    <select aria-label={t('assignments.content.map')} className={selectCls} value={contentId} onChange={(e) => setContentId(e.target.value)}>
                        <option value="">{t('common.choose')}</option>
                        {maps.map((m) => <option key={m.id} value={String(m.id)}>{m.title} · v{m.published_version}</option>)}
                    </select>
                )}
                {contentType === 'map' && <p className="text-xs text-gray-500 dark:text-gray-400">{t('assignments.versionPinned')}</p>}
            </fieldset>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label={t('assignments.titleField')} hint={t('assignments.titleHint')}>
                    {(id) => <input id={id} className={inputCls} maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />}
                </Field>
                <Field label={t('assignments.due')}>
                    {(id) => <input id={id} type="date" className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />}
                </Field>
            </div>
            <Field label={t('assignments.note')}>
                {(id) => <textarea id={id} className={inputCls} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
        </Modal>
    );
};

export default AssignmentDialog;
