// Заявки и подписки вузов: активация по документу об оплате (docs/ROLES.md).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { rolesAdmin, type SubscriptionRow } from '../../api/rolesAdminApi';
import { dayLabel } from '../../api/teacherApi';
import { Badge, Btn, Empty, Section, Table, Td } from './learning/ui';
import { inputCls } from './learning/helpers';

function Row({ item, busy, act }: { item: SubscriptionRow; busy: boolean; act: (action: () => Promise<unknown>) => void }) {
    const { t, i18n } = useTranslation('adminLearning');
    const [document, setDocument] = useState('');
    const [confirm, setConfirm] = useState(false);
    const state = item.status === 'active' && item.expired ? 'expired' : item.status;
    return (
        <tr data-subscription={item.organization} data-status={state}>
            <Td><span className="font-semibold">{item.organization}</span></Td>
            <Td>{t('roles.subscription.size', { seats: item.seats, used: item.seats_used, months: item.months })}</Td>
            <Td>
                <Badge tone={state === 'active' ? 'good' : state === 'requested' ? 'warn' : 'neutral'}>{t(`roles.subscription.status.${state}`)}</Badge>
                {item.ends_on && (
                    <span className="block text-xs text-gray-500">
                        {dayLabel(item.starts_on!, i18n.language)} — {dayLabel(item.ends_on, i18n.language)}
                    </span>
                )}
                {item.document && <span className="block break-all text-xs text-gray-500">{item.document}</span>}
            </Td>
            <Td>
                <div className="flex flex-col items-start gap-2">
                    {item.status === 'requested' && (
                        <>
                            <input className={inputCls} maxLength={120} value={document} placeholder={t('roles.subscription.document')}
                                aria-label={t('roles.subscription.document')} onChange={(e) => setDocument(e.target.value)} />
                            <Btn small variant="primary" disabled={busy || !document.trim()}
                                onClick={() => act(() => rolesAdmin.activate(item.id, document.trim()))}>{t('roles.subscription.activate')}</Btn>
                        </>
                    )}
                    {item.status !== 'cancelled' && (
                        <Btn small variant="danger" disabled={busy}
                            onClick={() => {
                                if (!confirm) { setConfirm(true); return; }
                                setConfirm(false);
                                act(() => rolesAdmin.cancel(item.id));
                            }}>{t(confirm ? 'roles.subscription.cancelConfirm' : 'roles.subscription.cancel')}</Btn>
                    )}
                </div>
            </Td>
        </tr>
    );
}

export default function SubscriptionsSection({ items, busy, act }: {
    items: SubscriptionRow[]; busy: boolean; act: (action: () => Promise<unknown>) => void;
}) {
    const { t } = useTranslation('adminLearning');
    return (
        <Section title={t('roles.subscription.title')}>
            <p className="mb-2 text-sm text-gray-500 dark:text-gray-400">{t('roles.subscription.hint')}</p>
            {items.length === 0 ? <Empty title={t('roles.subscription.empty')} /> : (
                <Table label={t('roles.subscription.title')}
                    head={[t('roles.subscription.organization'), t('roles.subscription.what'), t('roles.subscription.state'), t('roles.subscription.actions')]}>
                    {items.map((item) => <Row key={item.id} item={item} busy={busy} act={act} />)}
                </Table>
            )}
        </Section>
    );
}
