// src/components/admin/ai/AiProviders.tsx
//
// Подключения провайдеров. Форма показывает только поля выбранного
// провайдера (из каталога сервера). Секретные поля — только на запись:
// не заполняются из API (сервер их не отдаёт), живут лишь в состоянии формы
// и очищаются после отправки; показывается «сохранён, …1234».
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { aiAdmin, type Catalog, type Connection, type ProviderSpec, type RemoteModel } from '../../../api/aiAdminApi';
import { errorText } from '../../../api/learningAdminApi';
import { Badge, Btn, Empty, Field, LoadError, Loading, Modal, Notice, PageHeader, Table, Td } from '../learning/ui';
import { inputCls, selectCls, useFormatDate } from '../learning/helpers';
import { useLoad } from './useLoad';

type Mode = { kind: 'create' } | { kind: 'edit'; conn: Connection };

export default function AiProviders() {
    const { t } = useTranslation('adminAi');
    const fmt = useFormatDate();
    const [showArchived, setShowArchived] = useState(false);
    const { data, error, loading, reload } = useLoad(
        () => Promise.all([aiAdmin.catalog(), aiAdmin.connections(showArchived)]), [showArchived]);
    const [mode, setMode] = useState<Mode | null>(null);
    const [busy, setBusy] = useState<number | null>(null);
    const [flash, setFlash] = useState<{ tone: 'good' | 'bad' | 'info'; text: string } | null>(null);
    const [remote, setRemote] = useState<{ conn: Connection; items: RemoteModel[] } | null>(null);

    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const [catalog, conns] = data;

    const runTest = async (c: Connection) => {
        setBusy(c.id);
        setFlash(null);
        try {
            const r = await aiAdmin.testConnection(c.id);
            setFlash({ tone: r.ok ? 'good' : r.ok === null ? 'info' : 'bad', text: `${c.name}: ${r.message}` });
            reload();
        } catch (e) {
            setFlash({ tone: 'bad', text: errorText(e, t('common.actionFailed')) });
        } finally {
            setBusy(null);
        }
    };
    const loadRemote = async (c: Connection) => {
        setBusy(c.id);
        setFlash(null);
        try {
            setRemote({ conn: c, items: await aiAdmin.remoteModels(c.id) });
        } catch (e) {
            setFlash({ tone: 'bad', text: errorText(e, t('common.actionFailed')) });
        } finally {
            setBusy(null);
        }
    };
    const rotate = async () => {
        if (!window.confirm(t('providers.rotateConfirm'))) return;
        setFlash(null);
        try {
            const r = await aiAdmin.rotateSecrets();
            setFlash({ tone: r.failed ? 'bad' : 'good', text: t('providers.rotateDone', { rotated: r.rotated, failed: r.failed, version: r.active_version }) });
            reload();
        } catch (e) {
            setFlash({ tone: 'bad', text: errorText(e, t('common.actionFailed')) });
        }
    };
    const archive = async (c: Connection) => {
        if (!window.confirm(t('providers.archiveConfirm', { name: c.name }))) return;
        try {
            await aiAdmin.archiveConnection(c.id);
            reload();
        } catch (e) {
            setFlash({ tone: 'bad', text: errorText(e, t('common.actionFailed')) });
        }
    };

    return (
        <div className="space-y-4">
            <PageHeader
                title={t('providers.title')}
                subtitle={t('providers.subtitle')}
                actions={<>
                    <label className="inline-flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                        <input type="checkbox" className="h-4 w-4 accent-brand" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                        {t('providers.showArchived')}
                    </label>
                    {catalog.secrets.configured && conns.length > 0 && <Btn onClick={() => void rotate()}>{t('providers.rotate')}</Btn>}
                    <Btn variant="primary" onClick={() => setMode({ kind: 'create' })} disabled={!catalog.secrets.configured}>
                        {t('providers.add')}
                    </Btn>
                </>}
            />
            {!catalog.secrets.configured && <Notice tone="warn" title={t('overview.noEncryptionTitle')}>{t('overview.noEncryptionText')}</Notice>}
            {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
            {conns.length === 0 ? (
                <Empty title={t('providers.empty')} hint={t('providers.emptyHint')} />
            ) : (
                <Table label={t('providers.title')} head={[t('providers.name'), t('providers.provider'), t('providers.key'), t('providers.status'), t('providers.lastCheck'), '']}>
                    {conns.map((c) => (
                        <tr key={c.id} data-testid="ai-connection-row">
                            <Td className="font-medium">{c.name}</Td>
                            <Td>
                                {c.provider_label}
                                <div className="mt-0.5 flex flex-wrap gap-1">
                                    {c.local && <Badge tone="info">{t('providers.local')}</Badge>}
                                    {c.test_only && <Badge tone="warn">{t('providers.testOnly')}</Badge>}
                                </div>
                            </Td>
                            <Td>
                                {Object.entries(c.secrets).map(([f, s]) => (
                                    <div key={f} className="whitespace-nowrap text-xs" data-testid="ai-secret-state">
                                        {s.has_secret ? t('providers.secretSaved', { hint: s.hint ?? '' }) : <span className="text-gray-400">{t('providers.secretMissing')}</span>}
                                    </div>
                                ))}
                            </Td>
                            <Td>
                                <Badge tone={c.status === 'active' ? 'good' : c.status === 'disabled' ? 'warn' : 'neutral'}>{t(`status.${c.status}`)}</Badge>
                            </Td>
                            <Td className="text-xs">
                                {c.last_test_at ? (
                                    <>
                                        <Badge tone={c.last_test_ok ? 'good' : c.last_test_ok === null ? 'neutral' : 'bad'}>
                                            {c.last_test_ok ? t('providers.ok') : c.last_test_ok === null ? t('providers.unknown') : t('providers.failed')}
                                        </Badge>
                                        <div className="mt-0.5 text-gray-500 dark:text-gray-400">{fmt(c.last_test_at, true)}</div>
                                        {c.last_test_message && <div className="mt-0.5 max-w-xs break-words text-gray-500 dark:text-gray-400">{c.last_test_message}</div>}
                                    </>
                                ) : '—'}
                            </Td>
                            <Td>
                                {c.status !== 'archived' && (
                                    <div className="flex flex-wrap justify-end gap-1.5">
                                        <Btn small onClick={() => void runTest(c)} disabled={busy === c.id}>{t('providers.test')}</Btn>
                                        <Btn small onClick={() => void loadRemote(c)} disabled={busy === c.id}>{t('providers.listModels')}</Btn>
                                        <Btn small onClick={() => setMode({ kind: 'edit', conn: c })}>{t('common.edit')}</Btn>
                                        <Btn small variant="danger" onClick={() => void archive(c)}>{t('providers.archive')}</Btn>
                                    </div>
                                )}
                            </Td>
                        </tr>
                    ))}
                </Table>
            )}
            {mode && <ConnectionForm catalog={catalog} mode={mode} onClose={() => setMode(null)} onSaved={() => { setMode(null); reload(); }} />}
            {remote && <RemoteModels conn={remote.conn} items={remote.items} onClose={() => setRemote(null)} />}
        </div>
    );
}

function ConnectionForm({ catalog, mode, onClose, onSaved }: { catalog: Catalog; mode: Mode; onClose: () => void; onSaved: () => void }) {
    const { t } = useTranslation('adminAi');
    const editing = mode.kind === 'edit' ? mode.conn : null;
    const [provider, setProvider] = useState<string>(editing?.provider ?? catalog.providers[0]?.key ?? '');
    const [name, setName] = useState(editing?.name ?? '');
    const [params, setParams] = useState<Record<string, string>>(editing?.params ?? {});
    // Секреты — только то, что администратор ввёл сейчас. Не заполняются из API.
    const [secrets, setSecrets] = useState<Record<string, string>>({});
    const [clear, setClear] = useState<string[]>([]);
    const [status, setStatus] = useState(editing?.status ?? 'active');
    const [err, setErr] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const spec: ProviderSpec | undefined = catalog.providers.find((p) => p.key === provider);

    const submit = async () => {
        if (!spec) return;
        setSaving(true);
        setErr(null);
        const plainParams = Object.fromEntries(
            spec.fields.filter((f) => !f.secret).map((f) => [f.name, params[f.name] ?? '']).filter(([, v]) => v));
        const enteredSecrets = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v.trim()));
        try {
            if (editing) {
                await aiAdmin.updateConnection(editing.id, {
                    name, params: plainParams, secrets: enteredSecrets, clear_secrets: clear,
                    status: status === 'archived' ? undefined : status,
                });
            } else {
                await aiAdmin.createConnection({ provider, name: name || spec.label, params: plainParams, secrets: enteredSecrets });
            }
            setSecrets({});
            onSaved();
        } catch (e) {
            setSecrets({});  // значение ключа не держим в памяти после попытки
            setErr(errorText(e, t('common.actionFailed')));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal wide title={editing ? t('providers.editTitle', { name: editing.name }) : t('providers.addTitle')} onClose={onClose}
               footer={<>
                   <Btn onClick={onClose}>{t('common.cancel')}</Btn>
                   <Btn variant="primary" onClick={() => void submit()} disabled={saving || !spec}>{t('common.save')}</Btn>
               </>}>
            {err && <Notice tone="bad">{err}</Notice>}
            <Field label={t('providers.provider')}>
                {(id) => (
                    <select id={id} className={selectCls} value={provider} disabled={!!editing}
                            onChange={(e) => { setProvider(e.target.value); setParams({}); setSecrets({}); }}>
                        {catalog.providers.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                    </select>
                )}
            </Field>
            {spec && (
                <div className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:bg-gray-700/50 dark:text-gray-300 space-y-1">
                    {spec.fixed_base_url && <div>{t('providers.fixedUrl')}: <code>{spec.fixed_base_url}</code></div>}
                    {spec.external ? <div>{t('providers.externalNote')}</div> : <div>{t('providers.localNote')}</div>}
                    {spec.notes && <div>{spec.notes}</div>}
                    {spec.docs_url && <div><a className="text-brand hover:underline" href={spec.docs_url} target="_blank" rel="noreferrer noopener">{t('providers.docs')}</a></div>}
                    {spec.custom_url && spec.local && (
                        <div>{t('providers.allowedLocal')}: {catalog.local_endpoints.length ? catalog.local_endpoints.join(', ') : t('providers.noneConfigured')}</div>
                    )}
                    {spec.custom_url && !spec.local && (
                        <div>{t('providers.allowedCustom')}: {catalog.custom_hosts.length ? catalog.custom_hosts.join(', ') : t('providers.noneConfigured')}</div>
                    )}
                </div>
            )}
            <Field label={t('providers.name')}>
                {(id) => <input id={id} className={inputCls} value={name} maxLength={120} placeholder={spec?.label} onChange={(e) => setName(e.target.value)} />}
            </Field>
            {spec?.fields.map((f) => f.secret ? (
                <Field key={f.name} label={`${f.label}${f.required ? ' *' : ''}`}
                       hint={editing?.secrets[f.name]?.has_secret ? t('providers.secretKeepHint', { hint: editing.secrets[f.name].hint ?? '' }) : f.help}>
                    {(id) => (
                        <div className="space-y-1">
                            <input id={id} type="password" autoComplete="new-password" spellCheck={false} className={inputCls}
                                   data-testid={`ai-secret-${f.name}`}
                                   value={secrets[f.name] ?? ''} onChange={(e) => setSecrets({ ...secrets, [f.name]: e.target.value })}
                                   placeholder={editing?.secrets[f.name]?.has_secret ? t('providers.secretPlaceholderKeep') : ''} />
                            {editing?.secrets[f.name]?.has_secret && (
                                <label className="inline-flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                                    <input type="checkbox" className="h-3.5 w-3.5 accent-cardinal" checked={clear.includes(f.name)}
                                           onChange={(e) => setClear(e.target.checked ? [...clear, f.name] : clear.filter((x) => x !== f.name))} />
                                    {t('providers.clearSecret')}
                                </label>
                            )}
                        </div>
                    )}
                </Field>
            ) : (
                <Field key={f.name} label={`${f.label}${f.required ? ' *' : ''}`} hint={f.help}>
                    {(id) => f.choices ? (
                        <select id={id} className={selectCls} value={params[f.name] ?? ''} onChange={(e) => setParams({ ...params, [f.name]: e.target.value })}>
                            <option value="">—</option>
                            {Object.entries(f.choices).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                        </select>
                    ) : (
                        <input id={id} className={inputCls} value={params[f.name] ?? ''} spellCheck={false}
                               onChange={(e) => setParams({ ...params, [f.name]: e.target.value })} />
                    )}
                </Field>
            ))}
            {editing && editing.status !== 'archived' && (
                <Field label={t('providers.status')}>
                    {(id) => (
                        <select id={id} className={selectCls} value={status} onChange={(e) => setStatus(e.target.value as Connection['status'])}>
                            <option value="active">{t('status.active')}</option>
                            <option value="disabled">{t('status.disabled')}</option>
                        </select>
                    )}
                </Field>
            )}
        </Modal>
    );
}

function RemoteModels({ conn, items, onClose }: { conn: Connection; items: RemoteModel[]; onClose: () => void }) {
    const { t } = useTranslation('adminAi');
    const [done, setDone] = useState<string[]>([]);
    const [err, setErr] = useState<string | null>(null);
    const register = async (m: RemoteModel) => {
        setErr(null);
        try {
            await aiAdmin.createModel({
                connection_id: conn.id, model_id: m.id, display_name: m.display_name,
                context_window: m.context_window ?? undefined, max_output_tokens: m.max_output_tokens ?? undefined,
            });
            setDone([...done, m.id]);
        } catch (e) {
            setErr(errorText(e, t('common.actionFailed')));
        }
    };
    return (
        <Modal wide title={t('providers.remoteTitle', { name: conn.name })} onClose={onClose} footer={<Btn onClick={onClose}>{t('common.close')}</Btn>}>
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('providers.remoteHint')}</p>
            {err && <Notice tone="bad">{err}</Notice>}
            {items.length === 0 ? <Empty title={t('providers.remoteEmpty')} /> : (
                <Table head={[t('models.modelId'), t('models.context'), '']}>
                    {items.map((m) => (
                        <tr key={m.id}>
                            <Td><code className="text-xs">{m.id}</code></Td>
                            <Td>{m.context_window ?? '—'}</Td>
                            <Td>
                                {m.registered || done.includes(m.id)
                                    ? <Badge tone="good">{t('providers.registered')}</Badge>
                                    : <Btn small onClick={() => void register(m)}>{t('providers.register')}</Btn>}
                            </Td>
                        </tr>
                    ))}
                </Table>
            )}
        </Modal>
    );
}
