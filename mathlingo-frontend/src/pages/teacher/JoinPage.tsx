// Приглашение в группу: /join#code=…
import { needsOnboarding } from '../../features/onboarding/needsOnboarding';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { acceptInvite, errorInfo, previewInvite, type InvitePreview } from '../../api/teacherApi';
import { useAuth } from '../../context/AuthContext';
import { FeatureUnavailable } from '../../features/flags/FeatureGate';
import { pendingInvite, rememberInvite } from '../../features/roles/pendingInvite';
import { CARD, PRIMARY, QUIET } from './common';

type View = { kind: 'loading' | 'no-code' | 'invalid' | 'disabled' | 'error' } | { kind: 'ready'; invite: InvitePreview; joined: boolean };

export default function JoinPage() {
    const { t } = useTranslation('studentPlatform');
    const { status } = useAuth();
    const { hash } = useLocation();
    const navigate = useNavigate();
    const [code] = useState(() => {
        const fromLink = new URLSearchParams(hash.slice(1)).get('code');
        if (fromLink) rememberInvite(fromLink);
        return fromLink ?? pendingInvite();
    });
    const [view, setView] = useState<View>({ kind: code ? 'loading' : 'no-code' });
    const [busy, setBusy] = useState(false);
    // Новичка после вступления ведём к онбордингу, остальных — к обучению.
    const [onboarding, setOnboarding] = useState(false);
    const joined = view.kind === 'ready' && view.invite.state === 'already_member';
    useEffect(() => {
        if (!joined) return;
        let alive = true;
        needsOnboarding().then((needed) => { if (alive) setOnboarding(needed); });
        return () => { alive = false; };
    }, [joined]);

    // Код больше не нужен в адресной строке и истории.
    useEffect(() => { if (hash) navigate('/join', { replace: true }); }, [hash, navigate]);

    const fail = (error: unknown) => {
        const { code: reason } = errorInfo(error);
        // Мёртвое приглашение и выключенный раздел не должны уводить сюда после каждого входа.
        if (reason === 'invite_invalid' || reason === 'feature_disabled') rememberInvite(null);
        setView({ kind: reason === 'invite_invalid' ? 'invalid' : reason === 'feature_disabled' ? 'disabled' : 'error' });
    };

    useEffect(() => {
        if (!code || status !== 'authenticated') return;
        let alive = true;
        previewInvite(code).then((invite) => {
            if (!alive) return;
            if (invite.state !== 'can_join') rememberInvite(null);
            setView({ kind: 'ready', invite, joined: false });
        }).catch((error: unknown) => { if (alive) fail(error); });
        return () => { alive = false; };
    }, [code, status]);

    const join = async () => {
        if (!code) return;
        setBusy(true);
        try {
            const invite = await acceptInvite(code);
            rememberInvite(null);
            setView({ kind: 'ready', invite, joined: true });
        } catch (error) {
            fail(error);
        } finally {
            setBusy(false);
        }
    };

    if (view.kind === 'disabled') return <FeatureUnavailable />;
    return (
        <div className="mx-auto w-full max-w-md space-y-4 px-4 pb-12 pt-24 text-gray-900 dark:text-white">
            <h1 className="text-2xl font-extrabold">{t('join.title')}</h1>
            <div className={`${CARD} space-y-3`} data-testid="join-card">
                {view.kind === 'no-code' && <p>{t('join.noCode')}</p>}
                {view.kind === 'invalid' && <p>{t('join.invalid')}</p>}
                {view.kind === 'error' && <p>{t('teacher.error')}</p>}
                {view.kind === 'loading' && status !== 'unauthenticated' && <p role="status">{t('teacher.loading')}</p>}
                {view.kind === 'loading' && status === 'unauthenticated' && (
                    <>
                        <p>{t('join.signIn')}</p>
                        <div className="flex flex-wrap gap-2">
                            <Link to="/login" className={`${PRIMARY} inline-flex items-center`}>{t('join.login')}</Link>
                            <Link to="/register" className={`${QUIET} inline-flex items-center`}>{t('join.register')}</Link>
                        </div>
                    </>
                )}
                {view.kind === 'ready' && (
                    <>
                        <p className="break-words">{t('join.invitation', { group: view.invite.group, teacher: view.invite.teacher })}</p>
                        {view.invite.state === 'can_join' && (
                            <>
                                <p className="text-sm text-gray-500 dark:text-gray-400">{t('join.visible')}</p>
                                <button type="button" className={PRIMARY} disabled={busy} onClick={join}>{t('join.accept')}</button>
                            </>
                        )}
                        {view.invite.state === 'already_member' && (
                            <>
                                <p role="status" className="font-bold">{view.joined ? t('join.joined') : t('join.member')}</p>
                                <Link to={onboarding ? '/onboarding' : '/games'} className={`${PRIMARY} inline-flex items-center`}>
                                    {t(onboarding ? 'join.toOnboarding' : 'join.toLearning')}
                                </Link>
                            </>
                        )}
                        {view.invite.state === 'in_other_group' && (
                            <>
                                <p>{t('join.otherGroup')}</p>
                                <Link to="/profile/settings" className={`${QUIET} inline-flex items-center`}>{t('join.manageGroup')}</Link>
                            </>
                        )}
                        {view.invite.state === 'not_student' && <p>{t('join.notStudent')}</p>}
                    </>
                )}
            </div>
        </div>
    );
}
