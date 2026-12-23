// Онбординг ученика: цель → диагностика → план первой недели (docs/ONBOARDING.md).
import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { fetchOnboarding, saveProfile, type Onboarding, type Profile } from '../../api/onboardingApi';
import { serverDate } from '../../api/teacherApi';
import { CARD, PRIMARY, QUIET, useLoad } from '../teacher/common';
import Screen from '../teacher/Screen';
import GoalWizard from './GoalWizard';
import PlanView from './PlanView';

export default function OnboardingPage() {
    const { t, i18n } = useTranslation('studentPlatform');
    const [state, setData, retry] = useLoad(useCallback(() => fetchOnboarding(), []));
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);

    const save = async (profile: Profile) => {
        setBusy(true);
        setFailed(false);
        try {
            setData(await saveProfile(profile));
            setEditing(false);
            window.scrollTo(0, 0);
        } catch {
            setFailed(true);
        } finally {
            setBusy(false);
        }
    };

    const content = (data: Onboarding) => {
        if (!data.eligible) return <p className={CARD} data-testid="onboarding-not-for-role">{t('onboarding.notForRole')}</p>;
        const { profile, pending, plan, assignment } = data;
        const wizard = editing || !profile;
        return (
            <>
                {assignment && (
                    <p className={`${CARD} break-words`} data-testid="onboarding-assignment">
                        <Link to="/games" className="inline-flex min-h-11 items-center font-bold text-brand dark:text-brand-light">
                            {t('onboarding.assignment', { title: assignment.title })}
                            {assignment.due_at && ` · ${serverDate(assignment.due_at).toLocaleDateString(i18n.language)}`}
                        </Link>
                    </p>
                )}
                {failed && <p role="alert" className="text-cardinal dark:text-red-400">{t('onboarding.saveError')}</p>}
                {wizard && <GoalWizard catalog={data.catalog} initial={profile} busy={busy} onSave={save} />}
                {!wizard && pending.length > 0 && (
                    <section className={`${CARD} space-y-3`} data-testid="pending-diagnostics">
                        <h2 className="font-extrabold">{t('onboarding.diagnostic')}</h2>
                        <p className="text-sm text-gray-500 dark:text-gray-400">{t('onboarding.diagnosticHint', { n: pending.length })}</p>
                        <ul className="space-y-1 text-sm">{pending.map((s) => <li key={s.skill_id} className="break-words">{s.name}</li>)}</ul>
                        <Link to={`/subject/${pending[0].subject_id}/skill/${pending[0].skill_id}/diagnostic`}
                            className={`${PRIMARY} inline-flex items-center`} data-testid="take-diagnostic">{t('onboarding.take')}</Link>
                    </section>
                )}
                {!wizard && profile && plan && <PlanView plan={plan} profile={profile} busy={busy}
                    onPace={(daily_minutes) => void save({ ...profile, daily_minutes })} />}
                {!wizard && !plan && pending.length === 0 && (
                    <section className={`${CARD} space-y-3`} data-testid="no-content">
                        <p>{t('onboarding.noContent')}</p>
                        <Link to="/games" className={`${QUIET} inline-flex items-center`}>{t('onboarding.openGames')}</Link>
                    </section>
                )}
                <div className="flex flex-wrap gap-2">
                    {!wizard && <button type="button" className={QUIET} onClick={() => setEditing(true)}>{t('onboarding.edit')}</button>}
                    <Link to="/dashboard" className={`${QUIET} inline-flex items-center`}>{t('onboarding.leave')}</Link>
                </div>
            </>
        );
    };

    return (
        <Screen state={state} retry={retry}>
            {(data) => (
                <>
                    <h1 className="text-2xl font-extrabold">{t('onboarding.title')}</h1>
                    {content(data)}
                </>
            )}
        </Screen>
    );
}
