// src/components/admin/platform/FeatureFlagsPanel.tsx
//
// Флаги функций (docs/FEATURE_FLAGS.md). Проверка — на сервере; здесь только
// управление. Критичные флаги (регистрация, техработы) меняются только с
// подтверждением и причиной; каждое изменение попадает в журнал.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { platformAdmin, type FlagState } from '../../../api/aiAdminApi';
import { errorText } from '../../../api/learningAdminApi';
import { getAdminRole } from '../../../utils/auth';
import { Badge, Btn, Field, LoadError, Loading, Modal, Notice, PageHeader, Section, Table, Td } from '../learning/ui';
import { inputCls, useFormatDate } from '../learning/helpers';
import { useLoad } from '../ai/useLoad';

// Роли staff; ученикам — через группы или список пользователей.
const ROLES = ['teacher', 'content_manager', 'superadmin'] as const;
const ids = (s: string) => s.split(/[\s,;]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);

export default function FeatureFlagsPanel() {
    const { t } = useTranslation('adminPlatform');
    const fmt = useFormatDate();
    const canEdit = getAdminRole() === 'superadmin';
    const { data, error, loading, reload } = useLoad(() => Promise.all([platformAdmin.flags(), canEdit ? platformAdmin.flagChanges() : Promise.resolve([])]));
    const [editing, setEditing] = useState<FlagState | null>(null);
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const [flags, changes] = data;
    return (
        <div className="space-y-6 p-4 sm:p-6">
            <PageHeader title={t('flags.title')} subtitle={t('flags.subtitle')} />
            <Table label={t('flags.title')} head={[t('flags.flag'), t('flags.state'), t('flags.audience'), t('flags.rules'), '']}>
                {flags.map((f) => (
                    <tr key={f.key} data-testid="flag-row">
                        <Td>
                            <div className="font-medium">{t(`flags.names.${f.key}`, { defaultValue: f.label })} {f.critical && <Badge tone="warn">{t('flags.critical')}</Badge>}{f.wired === false && <> <Badge>{t('flags.notWired')}</Badge></>}</div>
                            <div className="text-xs text-gray-500 dark:text-gray-400">{t(`flags.desc.${f.key}`, { defaultValue: f.description })}</div>
                        </Td>
                        <Td>
                            {f.enabled ? <Badge tone="good">{t('flags.on')}</Badge> : <Badge>{t('flags.off')}</Badge>}
                            {!f.overridden && <div className="text-xs text-gray-500">{t('flags.default')}</div>}
                        </Td>
                        <Td className="text-xs">{t(`flags.aud.${f.audience}`, { defaultValue: f.audience })}</Td>
                        <Td className="text-xs">
                            {f.rules.roles?.length ? <div>{t('flags.rolesShort')}: {f.rules.roles.join(', ')}</div> : null}
                            {f.rules.groups?.length ? <div>{t('flags.groupsShort')}: {f.rules.groups.join(', ')}</div> : null}
                            {f.rules.users?.length ? <div>{t('flags.usersShort')}: {f.rules.users.join(', ')}</div> : null}
                            {!f.rules.roles?.length && !f.rules.groups?.length && !f.rules.users?.length && (f.enabled ? t('flags.everyone') : '—')}
                        </Td>
                        <Td>{canEdit && <Btn small onClick={() => setEditing(f)}>{t('common.edit')}</Btn>}</Td>
                    </tr>
                ))}
            </Table>
            {editing && <FlagForm flag={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
            {canEdit && (
                <Section title={t('flags.changes')}>
                    {changes.length === 0 ? <p className="text-sm text-gray-500">{t('flags.noChanges')}</p> : (
                        <ul className="space-y-1 text-sm text-gray-700 dark:text-gray-300">
                            {changes.slice(0, 30).map((c) => (
                                <li key={c.id}>
                                    <span className="text-xs text-gray-500">{fmt(c.created_at, true)}</span> · <code className="text-xs">{c.key}</code> → {c.new.enabled ? t('flags.on') : t('flags.off')}
                                    {c.admin_id && <span className="text-xs text-gray-500"> · admin #{c.admin_id}</span>}
                                    {c.reason && <span className="text-xs"> · {c.reason}</span>}
                                </li>
                            ))}
                        </ul>
                    )}
                </Section>
            )}
        </div>
    );
}

function FlagForm({ flag, onClose, onSaved }: { flag: FlagState; onClose: () => void; onSaved: () => void }) {
    const { t } = useTranslation('adminPlatform');
    const [enabled, setEnabled] = useState(flag.enabled);
    const [roles, setRoles] = useState<string[]>(flag.rules.roles ?? []);
    const [groups, setGroups] = useState((flag.rules.groups ?? []).join(', '));
    const [users, setUsers] = useState((flag.rules.users ?? []).join(', '));
    const [reason, setReason] = useState('');
    const [confirm, setConfirm] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const save = async () => {
        setErr(null);
        try {
            await platformAdmin.putFlag(flag.key, {
                enabled, rules: { roles, groups: ids(groups), users: ids(users) },
                reason: reason.trim() || undefined, confirm: flag.critical ? confirm : undefined,
            });
            onSaved();
        } catch (e) {
            setErr(errorText(e, t('common.actionFailed')));
        }
    };
    const blocked = flag.critical && (!confirm || !reason.trim());
    return (
        <Modal title={t(`flags.names.${flag.key}`, { defaultValue: flag.label })} onClose={onClose}
               footer={<><Btn onClick={onClose}>{t('common.cancel')}</Btn><Btn variant="primary" disabled={blocked} onClick={() => void save()}>{t('common.save')}</Btn></>}>
            {err && <Notice tone="bad">{err}</Notice>}
            {flag.critical && <Notice tone="warn">{t(`flags.criticalWarn.${flag.key}`, { defaultValue: t('flags.criticalWarnDefault') })}</Notice>}
            <label className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-200">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                {t('flags.enabled')}
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('flags.rulesHint')}</p>
            <fieldset>
                <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('flags.roles')}</legend>
                <div className="mt-1 flex flex-wrap gap-3">
                    {ROLES.map((r) => (
                        <label key={r} className="inline-flex items-center gap-1.5 text-sm text-gray-700 dark:text-gray-300">
                            <input type="checkbox" className="h-4 w-4 accent-brand" checked={roles.includes(r)}
                                   onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))} />
                            {t(`flags.role.${r}`)}
                        </label>
                    ))}
                </div>
            </fieldset>
            <Field label={t('flags.groups')} hint={t('flags.idsHint')}>{(id) => <input id={id} className={inputCls} value={groups} onChange={(e) => setGroups(e.target.value)} />}</Field>
            <Field label={t('flags.users')} hint={t('flags.idsHint')}>{(id) => <input id={id} className={inputCls} value={users} onChange={(e) => setUsers(e.target.value)} />}</Field>
            <Field label={t('flags.reason')}>{(id) => <input id={id} maxLength={300} className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
            {flag.critical && (
                <label className="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
                    <input type="checkbox" className="h-4 w-4 accent-brand" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                    {t('flags.confirm')}
                </label>
            )}
        </Modal>
    );
}
