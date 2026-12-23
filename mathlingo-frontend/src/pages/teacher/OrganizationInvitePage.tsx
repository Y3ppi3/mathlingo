// Приглашение преподавателя от вуза: /organization-invite#code=…
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { acceptTeacherInvite, errorInfo, previewTeacherInvite, type TeacherInvitePreview } from '../../api/teacherApi';
import { useAuth } from '../../context/AuthContext';
import { FeatureUnavailable } from '../../features/flags/FeatureGate';
import { pendingTeacherInvite, rememberTeacherInvite } from '../../features/roles/pendingInvite';
import { CARD, PRIMARY, QUIET } from './common';

type View = { kind: 'loading' | 'no-code' | 'invalid' | 'disabled' | 'error' }
    | { kind: 'ready'; invite: TeacherInvitePreview; joined: boolean };

export default function OrganizationInvitePage() {
    const { t } = useTranslation('studentPlatform');
    const { status } = useAuth();
    const { hash } = useLocation();
    const navigate = useNavigate();
    const [code] = useState(() => {
        const fromLink = new URLSearchParams(hash.slice(1)).get('code');
        if (fromLink) rememberTeacherInvite(fromLink);
        return fromLink ?? pendingTeacherInvite();
    });
    const [view, setView] = useState<View>({ kind: code ? 'loading' : 'no-code' });
    const [busy, setBusy] = useState(false);
    const [agreed, setAgreed] = useState(false);

    // Код больше не нужен в адресной строке и истории.
    useEffect(() => { if (hash) navigate('/organization-invite', { replace: true }); }, [hash, navigate]);

    const fail = (error: unknown) => {
        const { code: reason } = errorInfo(error);
        if (reason === 'invite_invalid' || reason === 'feature_disabled') rememberTeacherInvite(null);
        setView({ kind: reason === 'invite_invalid' ? 'invalid' : reason === 'feature_disabled' ? 'disabled' : 'error' });
    };

    const show = (invite: TeacherInvitePreview) => {
        // С чужим аккаунтом приглашение пригодится после входа под своим.
        if (!['can_join', 'needs_consent', 'wrong_email'].includes(invite.state)) rememberTeacherInvite(null);
        setView({ kind: 'ready', invite, joined: false });
    };

    useEffect(() => {
        if (!code || status !== 'authenticated') return;
        let alive = true;
        previewTeacherInvite(code).then((invite) => { if (alive) show(invite); })
            .catch((error: unknown) => { if (alive) fail(error); });
        return () => { alive = false; };
    }, [code, status]);

    const accept = async (becomeTeacher: boolean) => {
        if (!code) return;
        setBusy(true);
        try {
            const invite = await acceptTeacherInvite(code, becomeTeacher);
            rememberTeacherInvite(null);
            setView({ kind: 'ready', invite, joined: true });
        } catch (error) {
            // Пока человек читал, место могли занять: показываем новое состояние.
            if (errorInfo(error).status === 409) await previewTeacherInvite(code).then(show).catch(fail);
            else fail(error);
        } finally {
            setBusy(false);
        }
    };

    if (view.kind === 'disabled') return <FeatureUnavailable />;
    return (
        <div className="mx-auto w-full max-w-md space-y-4 px-4 pb-12 pt-24 text-gray-900 dark:text-white">
            <h1 className="text-2xl font-extrabold">{t('teacherInvite.title')}</h1>
            <div className={`${CARD} space-y-3`} data-testid="teacher-invite-card">
                {view.kind === 'no-code' && <p>{t('join.noCode')}</p>}
                {view.kind === 'invalid' && <p>{t('join.invalid')}</p>}
                {view.kind === 'error' && <p>{t('teacher.error')}</p>}
                {view.kind === 'loading' && status !== 'unauthenticated' && <p role="status">{t('teacher.loading')}</p>}
                {view.kind === 'loading' && status === 'unauthenticated' && (
                    <>
                        <p>{t('teacherInvite.signIn')}</p>
                        <div className="flex flex-wrap gap-2">
                            <Link to="/login" className={`${PRIMARY} inline-flex items-center`}>{t('join.login')}</Link>
                            <Link to="/register" className={`${QUIET} inline-flex items-center`}>{t('join.register')}</Link>
                        </div>
                    </>
                )}
                {view.kind === 'ready' && (
                    <>
                        <p className="break-words font-bold">{t('teacherInvite.from', { organization: view.invite.organization })}</p>
                        {(view.invite.state === 'can_join' || view.invite.state === 'needs_consent') && (
                            <>
                                <p className="text-sm text-gray-500 dark:text-gray-400">{t('teacherInvite.powers')}</p>
                                {view.invite.state === 'needs_consent' && (
                                    <label className="flex min-h-11 items-start gap-2 text-sm">
                                        <input type="checkbox" className="mt-1 h-5 w-5" checked={agreed} data-testid="become-teacher"
                                            onChange={(e) => setAgreed(e.target.checked)} />
                                        <span>{t('teacherInvite.consent')}</span>
                                    </label>
                                )}
                                <button type="button" className={PRIMARY} disabled={busy || (view.invite.state === 'needs_consent' && !agreed)}
                                    onClick={() => void accept(view.invite.state === 'needs_consent')}>{t('teacherInvite.accept')}</button>
                            </>
                        )}
                        {view.invite.state === 'already_member' && (
                            <>
                                <p role="status">{view.joined ? t('teacherInvite.joined') : t('teacherInvite.member')}</p>
                                <Link to="/teacher" className={`${PRIMARY} inline-flex items-center`}>{t('teacherInvite.toCabinet')}</Link>
                            </>
                        )}
                        {!['can_join', 'needs_consent', 'already_member'].includes(view.invite.state) && (
                            <p data-testid="teacher-invite-blocked">{t(`teacherInvite.state.${view.invite.state as 'used'}`)}</p>
                        )}
                        {view.invite.state === 'in_group' && (
                            <Link to="/profile/settings" className={`${QUIET} inline-flex items-center`}>{t('join.manageGroup')}</Link>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
