// Подписка вуза и преподаватели: заявка, места, приглашения и отключение.
import { useCallback, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
    dayLabel, disconnectTeacher, errorInfo, fetchUniversityAccount, inviteTeacher, requestSubscription,
    revokeTeacherInvite, withdrawSubscriptionRequest, type UniversityAccount,
} from '../../api/teacherApi';
import { CARD, FIELD, PRIMARY, QUIET, useLoad } from './common';

const TERMS = [1, 3, 6, 12];

export default function UniversityAccess({ onTeachersChanged }: { onTeachersChanged: () => void }) {
    const { t, i18n } = useTranslation('studentPlatform');
    const [state, setAccount, retry] = useLoad(useCallback(() => fetchUniversityAccount(), []));
    const [typedSeats, setSeats] = useState<string | null>(null);
    const [months, setMonths] = useState(6);
    const [email, setEmail] = useState('');
    const [made, setMade] = useState<{ url: string; sent: boolean } | null>(null);
    const [confirm, setConfirm] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    if (state.status !== 'ready') {
        if (state.status !== 'error') return null;
        return <button type="button" className={QUIET} onClick={retry}>{t('teacher.retry')}</button>;
    }
    const account: UniversityAccount = state.data;
    const pending = account.history.find((i) => i.status === 'requested');
    const day = (value: string) => dayLabel(value, i18n.language);
    // При продлении подставляется нынешнее число мест.
    const seats = typedSeats ?? String(account.seats ?? 10);
    const full = account.seats !== null && account.seats_used >= account.seats;

    const run = async (action: () => Promise<void>) => {
        setBusy(true);
        setError('');
        try {
            await action();
        } catch (err) {
            const { code, status } = errorInfo(err);
            setError(t(code === 'no_seats' ? 'subscription.noSeats' : code === 'no_subscription' ? 'subscription.none'
                : status === 422 ? 'teacher.emailInvalid' : status === 429 ? 'teacher.emailLimit' : 'teacher.error'));
        } finally {
            setBusy(false);
        }
    };

    const request = (e: FormEvent) => {
        e.preventDefault();
        void run(async () => setAccount(await requestSubscription(Number(seats), months)));
    };

    const invite = (e: FormEvent) => {
        e.preventDefault();
        setMade(null);
        void run(async () => {
            const next = await inviteTeacher(email.trim());
            setAccount(next);
            setEmail('');
            setMade({ url: `${window.location.origin}/organization-invite#code=${next.code}`, sent: next.sent });
        });
    };

    return (
        <>
            {error && <p role="alert" className="text-cardinal dark:text-red-400">{error}</p>}
            <section className={`${CARD} space-y-3`} data-testid="subscription">
                <h2 className="font-extrabold">{t('subscription.title')}</h2>
                <p className="font-bold" data-testid="subscription-state">
                    {account.until
                        ? t('subscription.active', { date: day(account.until), used: account.seats_used, seats: account.seats })
                        : t('subscription.none')}
                </p>
                {pending ? (
                    <>
                        <p className="text-sm" data-testid="subscription-pending">{t('subscription.pending', { seats: pending.seats, months: pending.months })}</p>
                        <button type="button" className={QUIET} disabled={busy}
                            onClick={() => void run(async () => setAccount(await withdrawSubscriptionRequest()))}>{t('subscription.withdraw')}</button>
                    </>
                ) : (
                    <form onSubmit={request} className="space-y-2">
                        <div className="flex flex-col gap-2 sm:flex-row">
                            <label className="flex-1 text-sm font-bold">
                                {t('subscription.seats')}
                                <input type="number" min={1} max={1000} required className={`${FIELD} mt-1 font-normal`} value={seats}
                                    onChange={(e) => setSeats(e.target.value)} data-testid="seats" />
                            </label>
                            <label className="flex-1 text-sm font-bold">
                                {t('subscription.term')}
                                <select className={`${FIELD} mt-1 font-normal`} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                                    {TERMS.map((m) => <option key={m} value={m}>{t('subscription.months', { n: m })}</option>)}
                                </select>
                            </label>
                        </div>
                        <p className="text-sm text-gray-500 dark:text-gray-400">{t('subscription.how')}</p>
                        <button type="submit" className={PRIMARY} disabled={busy}>
                            {t(account.until ? 'subscription.renew' : 'subscription.request')}
                        </button>
                    </form>
                )}
                {account.history.some((i) => i.status === 'active') && (
                    <ul className="space-y-1 text-sm text-gray-500 dark:text-gray-400">
                        {account.history.filter((i) => i.status === 'active').map((i) => (
                            <li key={i.id}>{t('subscription.period', { from: day(i.starts_on!), to: day(i.ends_on!), seats: i.seats })}</li>
                        ))}
                    </ul>
                )}
            </section>

            <section className={`${CARD} space-y-3`} data-testid="organization-teachers">
                <h2 className="font-extrabold">{t('subscription.teachers')}</h2>
                {account.teachers.map((teacher) => (
                    <div key={teacher.id} className="flex items-center justify-between gap-3" data-testid="connected-teacher">
                        <span className="min-w-0 break-words font-bold">{teacher.username}</span>
                        <button type="button" className={QUIET} disabled={busy}
                            onClick={() => {
                                if (confirm !== teacher.id) { setConfirm(teacher.id); return; }
                                setConfirm(null);
                                void run(async () => {
                                    setAccount(await disconnectTeacher(teacher.id));
                                    onTeachersChanged();
                                });
                            }}>
                            {confirm === teacher.id ? t('subscription.disconnectConfirm') : t('subscription.disconnect')}
                        </button>
                    </div>
                ))}
                {account.seats === null ? (
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t('subscription.inviteNeedsSubscription')}</p>
                ) : full ? (
                    <p className="text-sm text-amber-700 dark:text-amber-300">{t('subscription.noSeats')}</p>
                ) : (
                    <form onSubmit={invite} className="space-y-2">
                        <label className="block text-sm font-bold">
                            {t('subscription.teacherEmail')}
                            <input type="email" required className={`${FIELD} mt-1 font-normal`} value={email}
                                onChange={(e) => setEmail(e.target.value)} data-testid="teacher-email" />
                        </label>
                        <button type="submit" className={PRIMARY} disabled={busy}>{t('subscription.invite')}</button>
                    </form>
                )}
                {made && (
                    <div className="space-y-1">
                        <p role="status" className="text-sm">{t(made.sent ? 'subscription.sent' : 'subscription.notSent')}</p>
                        <input readOnly className={FIELD} value={made.url} data-testid="teacher-invite-link"
                            aria-label={t('subscription.invite')} onFocus={(e) => e.target.select()} />
                    </div>
                )}
                {account.invites.map((i) => (
                    <div key={i.id} className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 break-all">{t('subscription.invited', { email: i.email })}</span>
                        <button type="button" className={QUIET} disabled={busy}
                            onClick={() => { setMade(null); void run(async () => setAccount(await revokeTeacherInvite(i.id))); }}>
                            {t('teacher.revoke')}
                        </button>
                    </div>
                ))}
            </section>
        </>
    );
}
