// Группа преподавателя своей организации: имя, архив и назначения. Учеников вуз не видит.
import { useCallback, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
    assignInOrganization, errorInfo, fetchOrganizationCatalog, fetchOrganizationGroup, renameOrganizationGroup,
    setOrganizationArchived, withdrawInOrganization, type OrganizationGroup,
} from '../../api/teacherApi';
import AssignmentsSection from './AssignmentsSection';
import { CARD, FIELD, QUIET, useLoad } from './common';
import Screen from './Screen';

export default function UniversityGroupPage() {
    const id = Number(useParams<{ groupId: string }>().groupId);
    const { t } = useTranslation('studentPlatform');
    const [state, setGroup, retry] = useLoad(useCallback(() => fetchOrganizationGroup(id), [id]));
    const [name, setName] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const run = async (action: () => Promise<OrganizationGroup>): Promise<boolean> => {
        setBusy(true);
        setError('');
        try {
            setGroup(await action());
            return true;
        } catch (err) {
            const { code, message } = errorInfo(err);
            setError(code === 'duplicate' ? t('teacher.duplicate')
                : code === 'subscription_required' ? t('tariffs.universityRequired') : message ?? t('teacher.error'));
            return false;
        } finally {
            setBusy(false);
        }
    };

    const rename = (e: FormEvent, group: OrganizationGroup) => {
        e.preventDefault();
        const next = (name ?? group.name).trim();
        if (next) void run(() => renameOrganizationGroup(id, next, group.description)).then((ok) => { if (ok) setName(null); });
    };

    return (
        <Screen state={state} retry={retry}>
            {(group) => (
                <>
                    <Link to="/university" className="inline-flex min-h-11 items-center text-sm font-bold text-brand dark:text-brand-light">← {t('university.title')}</Link>
                    <h1 className="break-words text-2xl font-extrabold">
                        {group.name}
                        {group.archived && <span className="ml-2 text-sm font-bold text-gray-500">{t('teacher.archived')}</span>}
                    </h1>
                    <p className="break-words text-sm text-gray-500 dark:text-gray-400">
                        {t('university.teacher', { name: group.teacher })} · {t('teacher.students', { n: group.member_count })}. {t('university.namesHidden')}
                    </p>
                    {error && <p role="alert" className="text-cardinal dark:text-red-400">{error}</p>}

                    <form onSubmit={(e) => rename(e, group)} className={`${CARD} space-y-2`}>
                        <label className="block text-sm font-bold">
                            {t('teacher.groupName')}
                            <input className={`${FIELD} mt-1 font-normal`} maxLength={120} value={name ?? group.name}
                                onChange={(e) => setName(e.target.value)} />
                        </label>
                        <button type="submit" className={QUIET} disabled={busy || name === null || !name.trim()}>{t('university.rename')}</button>
                    </form>

                    <AssignmentsSection assignments={group.assignments} canAssign={!group.archived} busy={busy}
                        loadCatalog={fetchOrganizationCatalog}
                        onAssign={(item, dueAt) => run(() => assignInOrganization(id, item, dueAt))}
                        onWithdraw={(assignmentId) => void run(() => withdrawInOrganization(id, assignmentId))} />

                    <button type="button" className={QUIET} disabled={busy} onClick={() => void run(() => setOrganizationArchived(id, !group.archived))}>
                        {group.archived ? t('teacher.restore') : t('teacher.archive')}
                    </button>
                </>
            )}
        </Screen>
    );
}
