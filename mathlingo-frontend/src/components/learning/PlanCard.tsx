// Учебный план на дашборде (флаг onboarding). Без флага не рисуется и ничего не запрашивает.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { fetchOnboarding, type Onboarding } from '../../api/onboardingApi';
import { useFeatures } from '../../features/flags/FeaturesContext';
import { lessonPath } from '../../features/onboarding/lessonPath';

export default function PlanCard() {
    const on = useFeatures().isOn('onboarding');
    const { t } = useTranslation('studentPlatform');
    const [data, setData] = useState<Onboarding | null>(null);

    useEffect(() => {
        if (!on) return;
        let alive = true;
        fetchOnboarding().then((d) => { if (alive) setData(d); }).catch(() => {});
        return () => { alive = false; };
    }, [on]);

    if (!on || !data?.eligible) return null;
    const next = data.plan?.next;

    return (
        <section className="card-soft mb-8 space-y-3 p-5" data-testid="plan-card">
            <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">{t('onboarding.title')}</h2>
            <p className="break-words text-sm text-gray-600 dark:text-gray-300">
                {!data.profile ? t('onboarding.cardEmpty')
                    : data.pending.length > 0 ? t('onboarding.diagnosticHint', { n: data.pending.length })
                        : next ? `${next.name} · ${t(`onboarding.kind.${next.kind}`)}${next.retry ? ` (${t('onboarding.again')})` : ''}`
                            : data.plan ? t('onboarding.done') : t('onboarding.noContent')}
            </p>
            {data.plan?.today_done && (
                <p className="text-sm text-gray-500 dark:text-gray-400" data-testid="plan-card-today">{t('onboarding.todayDoneShort')}</p>
            )}
            {data.assignment && (
                <Link to="/games" className="flex min-h-11 items-center break-words text-sm font-bold text-brand dark:text-brand-light" data-testid="plan-card-assignment">
                    {t('onboarding.assignment', { title: data.assignment.title })}
                </Link>
            )}
            <div className="flex flex-wrap gap-2">
                {next && <Link to={lessonPath(next)} className="btn-3d min-h-11 border-brand-deep bg-brand px-4 text-white">{t('onboarding.start')}</Link>}
                <Link to="/onboarding" className={`btn-3d min-h-11 px-4 ${next
                    ? 'border-gray-200 bg-white text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'
                    : 'border-brand-deep bg-brand text-white'}`}>
                    {t(data.profile ? 'onboarding.cardOpen' : 'onboarding.cardStart')}
                </Link>
            </div>
        </section>
    );
}
