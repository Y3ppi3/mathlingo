import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AccessLine from './AccessLine';
import {
    assign, createInvite, errorInfo, fetchCatalog, fetchGroup, removeMember, revokeInvite, serverDate,
    setArchived, withdraw, type GroupDetail,
} from '../../api/teacherApi';
import AssignmentsSection from './AssignmentsSection';
import EmailInvites from './EmailInvites';
import RosterSection from './RosterSection';
import { CARD, FIELD, PRIMARY, QUIET, useLoad } from './common';
import Screen from './Screen';

export default function TeacherGroupPage() {
    const id = Number(useParams<{ groupId: string }>().groupId);
    const { t, i18n } = useTranslation('studentPlatform');
    const [state, setGroup, retry] = useLoad(useCallback(() => fetchGroup(id), [id]));
    const [link, setLink] = useState('');
    const [copied, setCopied] = useState(false);
    // Удаление ученика — в два нажатия: второе подтверждает.
    const [confirm, setConfirm] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const run = async (action: () => Promise<GroupDetail | void>): Promise<boolean> => {
        setBusy(true);
        setError('');
        try {
            const next = await action();
            if (next) setGroup(next);
            return true;
        } catch (err) {
            const { code, message } = errorInfo(err);
            setError(code === 'duplicate' ? t('teacher.duplicate')
                : code === 'subscription_required' ? t('tariffs.required') : message ?? t('teacher.error'));
            return false;
        } finally {
            setBusy(false);
        }
    };

    const date = (value: string) => serverDate(value).toLocaleDateString(i18n.language);

    const invite = () => run(async () => {
        const created = await createInvite(id);
        // Код — во фрагменте: он не уходит на сервер вместе с адресом и не попадает в журналы.
        setLink(`${window.location.origin}/join#code=${created.code}`);
        setCopied(false);
        return fetchGroup(id);
    });

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
        } catch {
            document.querySelector<HTMLInputElement>('[data-testid="invite-link"]')?.select();
        }
    };

    return (
        <Screen state={state} retry={retry}>
            {(group) => (
                <>
                    <Link to="/teacher" className="inline-flex min-h-11 items-center text-sm font-bold text-brand dark:text-brand-light">← {t('teacher.title')}</Link>
                    <h1 className="break-words text-2xl font-extrabold">
                        {group.name}
                        {group.archived && <span className="ml-2 text-sm font-bold text-gray-500">{t('teacher.archived')}</span>}
                    </h1>
                    <AccessLine />
                    {error && <p role="alert" className="text-cardinal dark:text-red-400">{error}</p>}

                    <section className={`${CARD} space-y-3`}>
                        <h2 className="font-extrabold">{t('teacher.invite')}</h2>
                        {!group.archived && <button type="button" className={PRIMARY} disabled={busy} onClick={invite}>{t('teacher.newLink')}</button>}
                        {link && (
                            <>
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <input readOnly className={FIELD} data-testid="invite-link" aria-label={t('teacher.invite')} value={link} onFocus={(e) => e.target.select()} />
                                    <button type="button" className={QUIET} onClick={copy}>{copied ? t('teacher.copied') : t('teacher.copy')}</button>
                                </div>
                                <p className="text-sm text-gray-500 dark:text-gray-400">{t('teacher.linkOnce')}</p>
                            </>
                        )}
                        {group.invites.map((i) => (
                            <div key={i.id} className="flex items-center justify-between gap-3 text-sm">
                                <span>{t('teacher.validUntil', { date: date(i.expires_at) })}</span>
                                <button type="button" className={QUIET} disabled={busy}
                                    onClick={() => { setLink(''); void run(() => revokeInvite(id, i.id)); }}>{t('teacher.revoke')}</button>
                            </div>
                        ))}
                        {group.email_available && !group.archived && <EmailInvites groupId={id} onSent={setGroup} />}
                    </section>

                    <RosterSection group={group} onChange={setGroup} />

                    <section className={`${CARD} space-y-2`}>
                        <h2 className="font-extrabold">{t('teacher.members')}</h2>
                        {group.members.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">{t('teacher.noMembers')}</p>}
                        {group.members.map((m) => (
                            <div key={m.id} className="flex items-center justify-between gap-3" data-testid="member">
                                <span className="min-w-0 break-words">
                                    <span className="font-bold">{m.username}</span>
                                    <span className="block text-sm text-gray-500 dark:text-gray-400">
                                        {t('teacher.done', { done: m.assignments_done, total: m.assignments_total })}
                                    </span>
                                </span>
                                <button type="button" className={QUIET} disabled={busy}
                                    onClick={() => {
                                        if (confirm !== m.id) { setConfirm(m.id); return; }
                                        setConfirm(null);
                                        void run(() => removeMember(id, m.id));
                                    }}>
                                    {confirm === m.id ? t('teacher.removeConfirm') : t('teacher.remove')}
                                </button>
                            </div>
                        ))}
                    </section>

                    <AssignmentsSection assignments={group.assignments} canAssign={!group.archived} busy={busy} loadCatalog={fetchCatalog}
                        members={group.members}
                        onAssign={(item, dueAt, studentIds) => run(() => assign(id, item, dueAt, studentIds))}
                        onWithdraw={(assignmentId) => void run(() => withdraw(id, assignmentId))} />

                    <button type="button" className={QUIET} disabled={busy} onClick={() => { setLink(''); void run(() => setArchived(id, !group.archived)); }}>
                        {group.archived ? t('teacher.restore') : t('teacher.archive')}
                    </button>
                </>
            )}
        </Screen>
    );
}
