// Роли пользователей и вузы: назначает только superadmin (docs/ROLES.md).
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { rolesAdmin, type AccountItem, type OrganizationItem, type SubscriptionRow } from '../../api/rolesAdminApi';
import SubscriptionsSection from './SubscriptionsSection';
import { errorInfo, type AccountRole } from '../../api/teacherApi';
import { Btn, Empty, Loading, Notice, PageHeader, Section, Table, Td } from './learning/ui';
import { inputCls } from './learning/helpers';

const ROLES: AccountRole[] = ['student', 'teacher', 'university'];

function AccountRow({ account, busy, onSave }: {
    account: AccountItem; busy: boolean; onSave: (role: AccountRole, organizationName?: string) => void;
}) {
    const { t } = useTranslation('adminLearning');
    const [role, setRole] = useState(account.role);
    const [organization, setOrganization] = useState('');
    useEffect(() => setRole(account.role), [account.role]);
    return (
        <tr data-account={account.username}>
            <Td><span className="font-semibold">{account.username}</span><span className="block break-all text-xs text-gray-500">{account.email}</span></Td>
            <Td>
                <select className={inputCls} value={role} aria-label={t('roles.roleOf', { name: account.username })}
                    onChange={(e) => setRole(e.target.value as AccountRole)}>
                    {ROLES.map((r) => <option key={r} value={r}>{t(`roles.role.${r}`)}</option>)}
                </select>
                {role === 'university' && account.role !== 'university' && (
                    <input className={`${inputCls} mt-1`} maxLength={200} value={organization} placeholder={t('roles.organizationName')}
                        aria-label={t('roles.organizationName')} onChange={(e) => setOrganization(e.target.value)} />
                )}
            </Td>
            <Td><Btn disabled={busy || role === account.role} onClick={() => onSave(role, organization.trim() || undefined)}>{t('common.save')}</Btn></Td>
        </tr>
    );
}

export default function RolesPanel() {
    const { t } = useTranslation('adminLearning');
    const [query, setQuery] = useState('');
    const [accounts, setAccounts] = useState<AccountItem[] | null>(null);
    const [organizations, setOrganizations] = useState<OrganizationItem[]>([]);
    const [teachers, setTeachers] = useState<AccountItem[]>([]);
    const [subscriptions, setSubscriptions] = useState<SubscriptionRow[]>([]);
    const [error, setError] = useState('');
    const [off, setOff] = useState(false);
    const [busy, setBusy] = useState(false);

    const fail = useCallback((err: unknown) => {
        const { code, status } = errorInfo(err);
        if (code === 'feature_disabled') setOff(true);
        else setError(t(status === 422 ? 'roles.needOrganization' : code === 'in_other_organization' ? 'roles.otherOrganization' : code === 'no_seats' ? 'roles.noSeats' : 'common.saveFailed'));
    }, [t]);

    const load = useCallback(async (q: string) => {
        try {
            const [found, list, all, subs] = await Promise.all(
                [rolesAdmin.accounts(q), rolesAdmin.organizations(), rolesAdmin.teachers(), rolesAdmin.subscriptions()]);
            setSubscriptions(subs);
            setAccounts(found);
            setOrganizations(list);
            setTeachers(all);
        } catch (err) {
            fail(err);
            setAccounts((current) => current ?? []);
        }
    }, [fail]);
    useEffect(() => { void load(''); }, [load]);

    const act = async (action: () => Promise<unknown>) => {
        setBusy(true);
        setError('');
        try {
            await action();
            await load(query);
        } catch (err) {
            fail(err);
        } finally {
            setBusy(false);
        }
    };

    const search = (e: FormEvent) => { e.preventDefault(); setError(''); void load(query); };

    if (off) return <div className="p-4 sm:p-6"><Notice tone="warn" title={t('roles.off')} /></div>;
    if (!accounts) return <div className="p-6"><Loading /></div>;
    const connected = new Set(organizations.flatMap((o) => o.teachers.map((teacher) => teacher.id)));
    const free = teachers.filter((teacher) => !connected.has(teacher.id));

    return (
        <div className="space-y-5 p-4 sm:p-6">
            <PageHeader title={t('roles.title')} subtitle={t('roles.subtitle')} />
            {error && <Notice tone="bad" title={error} />}
            <form onSubmit={search} className="flex flex-wrap gap-2">
                <input className={`${inputCls} min-w-0 flex-1`} value={query} onChange={(e) => setQuery(e.target.value)}
                    aria-label={t('roles.search')} placeholder={t('roles.search')} data-testid="roles-search" />
                <Btn type="submit" variant="primary">{t('roles.find')}</Btn>
            </form>
            {accounts.length === 0 ? <Empty title={t('roles.empty')} hint={t('roles.emptyHint')} /> : (
                <Table label={t('roles.title')} head={[t('roles.account'), t('roles.roleColumn'), '']}>
                    {accounts.map((a) => (
                        <AccountRow key={a.id} account={a} busy={busy}
                            onSave={(role, name) => void act(() => rolesAdmin.setRole(a.id, role, name))} />
                    ))}
                </Table>
            )}
            {organizations.map((o) => (
                <Section key={o.id} title={o.name}>
                    <div className="space-y-2 text-sm text-gray-700 dark:text-gray-200" data-organization={o.name}>
                        <p>{t('roles.representative', { name: o.representative.username })}
                            {!o.representative.active && ` — ${t('roles.inactive')}`}</p>
                        {o.teachers.length === 0 && <p className="text-gray-500">{t('roles.noTeachers')}</p>}
                        {o.teachers.map((teacher) => (
                            <p key={teacher.id} className="flex items-center justify-between gap-3">
                                <span className="break-all">{teacher.username}</span>
                                <Btn variant="danger" disabled={busy}
                                    onClick={() => void act(() => rolesAdmin.setTeachers(o.id, { remove: [teacher.id] }))}>{t('roles.disconnect')}</Btn>
                            </p>
                        ))}
                        <select className={inputCls} value="" disabled={busy || free.length === 0} aria-label={t('roles.connect')}
                            onChange={(e) => { const id = Number(e.target.value); if (id) void act(() => rolesAdmin.setTeachers(o.id, { add: [id] })); }}>
                            <option value="">{free.length ? t('roles.connect') : t('roles.noFreeTeachers')}</option>
                            {free.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.username}</option>)}
                        </select>
                    </div>
                </Section>
            ))}
            <SubscriptionsSection items={subscriptions} busy={busy} act={(action) => void act(action)} />
        </div>
    );
}
