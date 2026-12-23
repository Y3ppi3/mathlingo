// Приглашения преподавателей на почту аккаунта: вступить или скрыть (docs/ROLES.md).
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { answerInvitation, fetchInvitations, type Invitation } from '../../api/teacherApi';
import { useFeatures } from '../../features/flags/FeaturesContext';

export default function InvitationsCard() {
    const { t } = useTranslation('studentPlatform');
    const on = useFeatures().isOn('teacher_accounts');
    const [list, setList] = useState<Invitation[]>([]);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const [joined, setJoined] = useState('');

    useEffect(() => {
        if (!on) return;
        let alive = true;
        fetchInvitations().then((r) => { if (alive) setList(r.invitations); }).catch(() => {});
        return () => { alive = false; };
    }, [on]);

    if (!on || (list.length === 0 && !joined)) return null;

    const answer = async (invitation: Invitation, accept: boolean) => {
        setBusy(true);
        setFailed(false);
        try {
            const next = await answerInvitation(invitation.id, accept);
            setList(next.invitations);
            setJoined(accept ? invitation.group : '');
        } catch {
            setFailed(true);
        } finally {
            setBusy(false);
        }
    };

    return (
        <section className="card-soft mb-8 space-y-3 p-5" data-testid="invitations">
            <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">{t('invitations.title')}</h2>
            {joined && <p role="status" className="break-words text-sm font-bold text-feather-shade dark:text-feather">{t('invitations.joined', { group: joined })}</p>}
            {list.map((i) => (
                <div key={i.id} className="space-y-2" data-testid="invitation">
                    <p className="break-words text-sm text-gray-700 dark:text-gray-200">{t('join.invitation', { group: i.group, teacher: i.teacher })}</p>
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t(i.state === 'can_join' ? 'join.visible' : 'join.otherGroup')}</p>
                    <div className="flex flex-wrap gap-2">
                        {i.state === 'can_join' && (
                            <button type="button" disabled={busy} onClick={() => void answer(i, true)}
                                className="btn-3d min-h-11 border-brand-deep bg-brand px-4 text-white disabled:opacity-50">{t('join.accept')}</button>
                        )}
                        <button type="button" disabled={busy} onClick={() => void answer(i, false)}
                            className="min-h-11 rounded-2xl border-2 border-gray-200 px-3 text-sm font-bold text-gray-700 disabled:opacity-50 dark:border-slate-600 dark:text-gray-200">
                            {t('invitations.decline')}
                        </button>
                    </div>
                </div>
            ))}
            {failed && <p role="alert" className="text-sm text-cardinal dark:text-red-400">{t('teacher.error')}</p>}
        </section>
    );
}
