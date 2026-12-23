// Тарифы в админке (superadmin, ВКР-07): цены из каталога и выдача доступа по
// документу. Денег платформа не принимает (ВКР-08).
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { tariffsAdmin, type SubscriptionGrant } from '../../api/tariffsAdminApi';
import type { Offer } from '../../api/tariffsApi';
import { dayLabel, errorInfo } from '../../api/teacherApi';
import { inputCls } from './learning/helpers';
import { Badge, Btn, Empty, Loading, Notice, PageHeader, Section, Table, Td } from './learning/ui';

function Row({ item, busy, cancel }: { item: SubscriptionGrant; busy: boolean; cancel: () => void }) {
    const { t, i18n } = useTranslation('adminLearning');
    const [confirm, setConfirm] = useState(false);
    const state = item.status === 'active' && item.expired ? 'expired' : item.status;
    return (
        <tr data-grant={item.user.username} data-status={state}>
            <Td><span className="font-semibold">{item.user.username}</span><span className="block break-all text-xs text-gray-500">{item.user.email}</span></Td>
            <Td>{t(`tariffs.plan.${item.plan}`)}, {t('tariffs.months', { n: item.months })}</Td>
            <Td>
                <Badge tone={state === 'active' ? 'good' : 'neutral'}>{t(`tariffs.status.${state}`)}</Badge>
                <span className="block text-xs text-gray-500">{dayLabel(item.starts_on, i18n.language)} — {dayLabel(item.ends_on, i18n.language)}</span>
                {item.document && <span className="block break-all text-xs text-gray-500">{item.document}</span>}
            </Td>
            <Td>
                {item.status === 'active' && (
                    <Btn small variant="danger" disabled={busy} onClick={() => { if (!confirm) { setConfirm(true); return; } setConfirm(false); cancel(); }}>
                        {t(confirm ? 'tariffs.cancelConfirm' : 'tariffs.cancel')}
                    </Btn>
                )}
            </Td>
        </tr>
    );
}

export default function TariffsPanel() {
    const { t } = useTranslation('adminLearning');
    const [data, setData] = useState<{ catalog: Offer[]; items: SubscriptionGrant[] } | null>(null);
    const [off, setOff] = useState(false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [account, setAccount] = useState('');
    const [code, setCode] = useState('student_1m');
    const [document, setDocument] = useState('');

    const fail = useCallback((err: unknown) => {
        const { code: reason } = errorInfo(err);
        if (reason === 'feature_disabled') setOff(true);
        else setError(t(reason === 'no_account' ? 'tariffs.noAccount' : reason === 'wrong_role' ? 'tariffs.wrongRole' : 'common.saveFailed'));
    }, [t]);
    const load = useCallback(() => tariffsAdmin.list().then(setData).catch((err) => {
        fail(err);
        setData((current) => current ?? { catalog: [], items: [] });
    }), [fail]);
    useEffect(() => { void load(); }, [load]);

    const act = async (action: () => Promise<unknown>) => {
        setBusy(true);
        setError('');
        try {
            await action();
            await load();
            return true;
        } catch (err) {
            fail(err);
            return false;
        } finally {
            setBusy(false);
        }
    };

    const grant = async (e: FormEvent) => {
        e.preventDefault();
        if (await act(() => tariffsAdmin.grant(account.trim(), code, document.trim()))) setAccount('');
    };

    if (off) return <div className="p-4 sm:p-6"><Notice tone="warn" title={t('tariffs.off')} /></div>;
    if (!data) return <div className="p-6"><Loading /></div>;
    const label = (offer: Offer) => `${t(`tariffs.plan.${offer.plan}`)}, ${t('tariffs.months', { n: offer.months })}`;

    return (
        <div className="space-y-5 p-4 sm:p-6">
            <PageHeader title={t('tariffs.title')} subtitle={t('tariffs.hint')} />
            {error && <Notice tone="bad" title={error} />}
            <Section title={t('tariffs.grant')}>
                <form onSubmit={grant} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    <input className={`${inputCls} sm:flex-1`} value={account} maxLength={254} onChange={(e) => setAccount(e.target.value)}
                        aria-label={t('tariffs.account')} placeholder={t('tariffs.account')} data-testid="grant-account" />
                    <select className={`${inputCls} sm:w-auto`} value={code} onChange={(e) => setCode(e.target.value)} aria-label={t('tariffs.offer')} data-testid="grant-code">
                        {data.catalog.map((offer) => <option key={offer.code} value={offer.code}>{label(offer)}</option>)}
                    </select>
                    <input className={`${inputCls} sm:flex-1`} value={document} maxLength={120} onChange={(e) => setDocument(e.target.value)}
                        aria-label={t('tariffs.document')} placeholder={t('tariffs.document')} data-testid="grant-document" />
                    <Btn type="submit" variant="primary" disabled={busy || !account.trim() || !document.trim()}>{t('tariffs.submit')}</Btn>
                </form>
            </Section>
            <Section title={t('tariffs.list')}>
                {data.items.length === 0 ? <Empty title={t('tariffs.empty')} /> : (
                    <Table label={t('tariffs.list')} head={[t('tariffs.user'), t('tariffs.offer'), t('tariffs.state'), '']}>
                        {data.items.map((item) => <Row key={item.id} item={item} busy={busy} cancel={() => void act(() => tariffsAdmin.cancel(item.id))} />)}
                    </Table>
                )}
            </Section>
            <Section title={t('tariffs.prices')}>
                <Table label={t('tariffs.prices')} head={[t('tariffs.offer'), t('tariffs.monthly'), t('tariffs.total')]}>
                    {data.catalog.map((offer) => (
                        <tr key={offer.code}><Td>{label(offer)}</Td><Td>{offer.monthly_rub} ₽</Td><Td>{offer.price_rub} ₽</Td></tr>
                    ))}
                </Table>
            </Section>
        </div>
    );
}
