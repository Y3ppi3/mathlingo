// src/pages/SubscriptionPage.tsx
//
// Тарифы (ВКР-07): что подключено и сколько стоит платный доступ. Цены, сроки и
// функции присылает сервер. Кнопки оплаты нет, пока платежи не подключены.
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { fetchMySubscription, type MySubscription } from '../api/tariffsApi';
import { dayLabel } from '../api/teacherApi';
import Screen from './teacher/Screen';
import { CARD, useLoad } from './teacher/common';

const HEAD = 'py-1 pr-3 text-left text-xs font-bold text-gray-500 dark:text-gray-400';

function Plan({ name, text, current, offers }: { name: string; text: string; current: boolean; offers?: MySubscription['offers'] }) {
    const { t, i18n } = useTranslation('studentPlatform');
    const rub = (value: number) => `${value.toLocaleString(i18n.language)} ₽`;
    return (
        <section className={`${CARD} space-y-2 ${current ? 'border-brand dark:border-brand' : ''}`} data-testid="tariff-plan" data-current={current}>
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-extrabold">
                {name}
                {current && <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs text-brand dark:text-brand-light">{t('tariffs.current')}</span>}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-300">{text}</p>
            {offers && (
                <table className="w-full text-sm">
                    <thead>
                        <tr><th className={HEAD}>{t('tariffs.term')}</th><th className={HEAD}>{t('tariffs.monthly')}</th><th className={HEAD}>{t('tariffs.total')}</th></tr>
                    </thead>
                    <tbody>
                        {offers.map((offer) => (
                            <tr key={offer.code} data-offer={offer.code} className="border-t border-gray-100 dark:border-slate-700">
                                <td className="py-2 pr-3">{t('tariffs.months', { n: offer.months })}</td>
                                <td className="py-2 pr-3 font-bold">{rub(offer.monthly_rub)}</td>
                                <td className="py-2">{rub(offer.price_rub)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </section>
    );
}

export default function SubscriptionPage() {
    const { t, i18n } = useTranslation('studentPlatform');
    const [state, , retry] = useLoad(fetchMySubscription);

    return (
        <Screen state={state} retry={retry}>
            {(mine) => {
                const date = mine.until ? dayLabel(mine.until, i18n.language) : '';
                return (
                    <>
                        <h1 className="text-2xl font-extrabold">{t('tariffs.title')}</h1>
                        <p data-testid="tariff-status" data-paid={mine.paid}>
                            {!mine.paid ? t('tariffs.none')
                                : mine.source === 'organization' ? t('tariffs.byUniversity', { organization: mine.organization, date })
                                    : t('tariffs.until', { date })}
                        </p>
                        {mine.role === 'student' && (
                            <>
                                <Plan name={t('tariffs.free')} text={t('tariffs.freeText')} current={!mine.paid} />
                                <Plan name={t('tariffs.student')} text={t('tariffs.studentText')} current={mine.paid} offers={mine.offers} />
                            </>
                        )}
                        {mine.role === 'teacher' && (
                            <Plan name={t('tariffs.teacher')} text={t('tariffs.teacherText')} current={mine.paid} offers={mine.offers} />
                        )}
                        {mine.role === 'university' && (
                            <p className={CARD}>
                                {t('tariffs.universityText')}{' '}
                                <Link to="/university" className="inline-flex min-h-11 items-center font-bold text-brand dark:text-brand-light">{t('tariffs.toUniversity')}</Link>
                            </p>
                        )}
                        {!mine.payment_available && <p className="text-sm text-gray-500 dark:text-gray-400">{t('tariffs.noPayment')}</p>}
                    </>
                );
            }}
        </Screen>
    );
}
