import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Plan, Profile } from '../../api/onboardingApi';
import { lessonPath, planDate } from '../../features/onboarding/lessonPath';
import { CARD, PRIMARY, QUIET } from '../teacher/common';

export default function PlanView({ plan, profile, busy, onPace }: {
    plan: Plan; profile: Profile; busy: boolean; onPace: (minutes: number) => void;
}) {
    const { t, i18n } = useTranslation('studentPlatform');
    const date = (value: string) => planDate(value, i18n.language);
    const { next, conflict, finish_date: finish } = plan;
    const kind = (l: { kind: 'practice' | 'recheck'; retry: boolean }) =>
        `${t(`onboarding.kind.${l.kind}`)}${l.retry ? ` (${t('onboarding.again')})` : ''}`;

    return (
        <div className="space-y-4" data-testid="plan">
            <section className={`${CARD} space-y-3`}>
                {next ? (
                    <>
                        <p className="break-words font-bold">{next.name} · {kind(next)}</p>
                        {plan.today_done && plan.next_date && (
                            <p className="text-sm text-gray-600 dark:text-gray-300" data-testid="today-done">
                                {t('onboarding.todayDone', { date: date(plan.next_date) })}
                            </p>
                        )}
                        <Link to={lessonPath(next)} className={`${PRIMARY} inline-flex items-center`} data-testid="start-lesson">{t('onboarding.start')}</Link>
                    </>
                ) : <p className="font-bold" data-testid="plan-done">{t('onboarding.done')}</p>}
                {finish && <p className="text-sm text-gray-500 dark:text-gray-400">{t('onboarding.finish', { date: date(finish) })}</p>}
            </section>

            {plan.deadline_passed && (
                <p className="rounded-3xl border-2 border-amber-300 bg-amber-50 p-5 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200" data-testid="deadline-passed">
                    {t('onboarding.deadlinePassed')}
                </p>
            )}

            {conflict && finish && (
                <section className="space-y-2 rounded-3xl border-2 border-amber-300 bg-amber-50 p-5 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200" data-testid="plan-conflict">
                    <p>{t(profile.motive === 'exam' ? 'onboarding.conflictExam' : 'onboarding.conflict', {
                        deadline: date(conflict.deadline), n: conflict.minutes_needed,
                        daily: profile.daily_minutes, finish: date(finish),
                    })}</p>
                    {conflict.minutes_needed <= 180 && (
                        <button type="button" className={QUIET} disabled={busy} onClick={() => onPace(conflict.minutes_needed)}>
                            {t('onboarding.useMinutes', { n: conflict.minutes_needed })}
                        </button>
                    )}
                </section>
            )}

            {plan.week.length > 0 && (
                <section className={`${CARD} space-y-3`}>
                    <h2 className="font-extrabold">{t('onboarding.week')}</h2>
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t('onboarding.weekTotal', { n: plan.week_minutes })}</p>
                    <ol className="space-y-3">
                        {plan.week.map((day) => (
                            <li key={day.date} className="border-t border-gray-100 pt-2 dark:border-slate-700" data-testid="plan-day">
                                <p className="text-sm font-bold">{date(day.date)} · {t('onboarding.minutes', { n: day.minutes })}</p>
                                {day.lessons.map((l) => (
                                    <p key={`${l.skill_id}-${l.kind}`} className="break-words text-sm text-gray-600 dark:text-gray-300">
                                        {l.name} — {kind(l)}, {t('onboarding.tasks', { n: l.tasks })}
                                    </p>
                                ))}
                            </li>
                        ))}
                    </ol>
                </section>
            )}

            <section className={`${CARD} space-y-3`}>
                <h2 className="font-extrabold">{t('onboarding.skills')}</h2>
                {plan.skills.map((s) => (
                    <div key={s.skill_id} className="break-words text-sm" data-testid="plan-skill" data-status={s.status}>
                        <p className="font-bold">{s.name}</p>
                        <p className="text-gray-500 dark:text-gray-400">
                            {t('onboarding.score', { correct: s.correct, total: s.total })} · {t(`onboarding.status.${s.status}`)}
                            {s.practice_skipped && ` · ${t('onboarding.skipped')}`}
                        </p>
                        {s.check && (
                            <p className="text-amber-700 dark:text-amber-300" data-testid="failed-check">
                                {t('onboarding.failedCheck', { correct: s.check.correct, total: s.check.total })}
                            </p>
                        )}
                        {(s.status === 'planned' || s.status === 'not_passed') && s.review.length > 0 && (
                            <p className="text-gray-500 dark:text-gray-400">{t('onboarding.review', { list: s.review.join('; ') })}</p>
                        )}
                    </div>
                ))}
                {plan.later.length > 0 && <p className="break-words text-sm">{t('onboarding.later', { list: plan.later.join('; ') })}</p>}
            </section>
        </div>
    );
}
