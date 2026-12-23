// src/components/admin/ai/AiModels.tsx
//
// Реестр моделей. Характеристики и цены вводятся вручную (или берутся из
// ответа провайдера при регистрации из списка моделей). Пустое поле —
// «неизвестно», а не ноль: интерфейс так и показывает.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { aiAdmin, type AiModel, type Connection, type ModelInput } from '../../../api/aiAdminApi';
import { errorText } from '../../../api/learningAdminApi';
import { getAdminRole } from '../../../utils/auth';
import { Badge, Btn, Empty, Field, LoadError, Loading, Modal, Notice, PageHeader, Table, Td } from '../learning/ui';
import { inputCls, selectCls } from '../learning/helpers';
import { useLoad } from './useLoad';

const CAPS = ['streaming', 'json_mode', 'json_schema', 'system_prompt'] as const;

export default function AiModels() {
    const { t } = useTranslation('adminAi');
    const canEdit = getAdminRole() === 'superadmin';
    const { data, error, loading, reload } = useLoad(() =>
        Promise.all([aiAdmin.models(), canEdit ? aiAdmin.connections() : Promise.resolve([] as Connection[])]));
    const [editing, setEditing] = useState<AiModel | 'new' | null>(null);
    const [flash, setFlash] = useState<string | null>(null);
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const [models, conns] = data;
    const unknown = <span className="text-gray-400" title={t('models.unknownHint')}>{t('models.unknown')}</span>;

    return (
        <div className="space-y-4">
            <PageHeader title={t('models.title')} subtitle={t('models.subtitle')}
                        actions={canEdit && <Btn variant="primary" onClick={() => setEditing('new')} disabled={!conns.length}>{t('models.add')}</Btn>} />
            {flash && <Notice tone="bad">{flash}</Notice>}
            {models.length === 0 ? <Empty title={t('models.empty')} hint={t('models.emptyHint')} /> : (
                <Table label={t('models.title')} head={[t('models.model'), t('models.connection'), t('models.status'), t('models.context'),
                    t('models.maxOutput'), t('models.price'), t('models.health'), '']}>
                    {models.map((m) => (
                        <tr key={m.id} data-testid="ai-model-row">
                            <Td>
                                <div className="font-medium">{m.display_name}</div>
                                <code className="text-xs text-gray-500 dark:text-gray-400">{m.model_id}</code>
                            </Td>
                            <Td className="text-xs">{m.connection_name}<div className="text-gray-500">{m.provider}</div></Td>
                            <Td><Badge tone={m.status === 'active' ? 'good' : 'neutral'}>{t(`status.${m.status}`)}</Badge></Td>
                            <Td>{m.context_window ?? unknown}</Td>
                            <Td>{m.max_output_tokens ?? unknown}</Td>
                            <Td className="text-xs whitespace-nowrap">
                                {m.price_known ? (
                                    <>
                                        <div>{t('models.inOut', { input: m.input_price_per_mtok, output: m.output_price_per_mtok, currency: m.currency })}</div>
                                        <div className="text-gray-500 dark:text-gray-400">{m.price_date ?? ''} {m.price_source ? `· ${m.price_source}` : ''}</div>
                                    </>
                                ) : unknown}
                            </Td>
                            <Td>
                                {m.breaker.open
                                    ? <Badge tone="bad" title={t('models.breakerOpenHint')}>{t('models.breakerOpen', { s: m.breaker.retry_in_s })}</Badge>
                                    : m.breaker.failures ? <Badge tone="warn">{t('models.failures', { n: m.breaker.failures })}</Badge>
                                    : <Badge tone="good">{t('providers.ok')}</Badge>}
                            </Td>
                            <Td>
                                {canEdit && (
                                    <div className="flex justify-end gap-1.5">
                                        {(m.breaker.open || m.breaker.failures > 0) && (
                                            <Btn small onClick={() => aiAdmin.resetBreaker(m.id).then(reload).catch((e) => setFlash(errorText(e, t('common.actionFailed'))))}>
                                                {t('models.resetBreaker')}
                                            </Btn>
                                        )}
                                        <Btn small onClick={() => setEditing(m)}>{t('common.edit')}</Btn>
                                    </div>
                                )}
                            </Td>
                        </tr>
                    ))}
                </Table>
            )}
            {editing && <ModelForm model={editing === 'new' ? null : editing} conns={conns} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
        </div>
    );
}

const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

function ModelForm({ model, conns, onClose, onSaved }: { model: AiModel | null; conns: Connection[]; onClose: () => void; onSaved: () => void }) {
    const { t } = useTranslation('adminAi');
    const [f, setF] = useState({
        connection_id: String(model?.connection_id ?? conns[0]?.id ?? ''),
        model_id: model?.model_id ?? '', display_name: model?.display_name ?? '', status: model?.status ?? 'active',
        context_window: model?.context_window?.toString() ?? '', max_output_tokens: model?.max_output_tokens?.toString() ?? '',
        input_price: model?.input_price_per_mtok ?? '', output_price: model?.output_price_per_mtok ?? '',
        currency: model?.currency ?? '', price_date: model?.price_date ?? '', price_source: model?.price_source ?? '',
        priority: String(model?.priority ?? 100), temperature: model?.default_params?.temperature?.toString() ?? '',
        notes: model?.notes ?? '',
    });
    const [caps, setCaps] = useState<Record<string, boolean>>(model?.capabilities ?? {});
    const [err, setErr] = useState<string | null>(null);
    const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

    const submit = async () => {
        setErr(null);
        const body: ModelInput = {
            display_name: f.display_name || f.model_id, status: f.status as AiModel['status'], capabilities: caps,
            context_window: num(f.context_window) as number, max_output_tokens: num(f.max_output_tokens) as number,
            input_price_per_mtok: f.input_price || undefined, output_price_per_mtok: f.output_price || undefined,
            currency: f.currency ? f.currency.toUpperCase() : undefined, price_date: f.price_date || undefined,
            price_source: f.price_source || undefined, priority: Number(f.priority) || 100,
            default_params: f.temperature ? { temperature: Number(f.temperature) } : {}, notes: f.notes || undefined,
        };
        // Пустое поле у существующей модели = «неизвестно» (сброс на сервере).
        if (model) {
            const clear: string[] = [];
            if (!f.context_window) clear.push('context_window');
            if (!f.max_output_tokens) clear.push('max_output_tokens');
            if (!f.input_price) clear.push('input_price_per_mtok');
            if (!f.output_price) clear.push('output_price_per_mtok');
            if (!f.currency) clear.push('currency');
            if (!f.price_date) clear.push('price_date');
            if (!f.price_source) clear.push('price_source');
            body.clear = clear;
        }
        try {
            if (model) await aiAdmin.updateModel(model.id, body);
            else await aiAdmin.createModel({ ...body, connection_id: Number(f.connection_id), model_id: f.model_id.trim() });
            onSaved();
        } catch (e) {
            setErr(errorText(e, t('common.actionFailed')));
        }
    };

    return (
        <Modal wide title={model ? t('models.editTitle') : t('models.addTitle')} onClose={onClose}
               footer={<><Btn onClick={onClose}>{t('common.cancel')}</Btn><Btn variant="primary" onClick={() => void submit()}>{t('common.save')}</Btn></>}>
            {err && <Notice tone="bad">{err}</Notice>}
            <Notice tone="info">{t('models.noInventHint')}</Notice>
            <div className="grid gap-3 sm:grid-cols-2">
                {!model && (
                    <Field label={t('models.connection')}>
                        {(id) => <select id={id} className={selectCls} value={f.connection_id} onChange={set('connection_id')}>
                            {conns.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.provider_label})</option>)}
                        </select>}
                    </Field>
                )}
                {!model && <Field label={t('models.modelId')}>{(id) => <input id={id} className={inputCls} value={f.model_id} onChange={set('model_id')} spellCheck={false} />}</Field>}
                <Field label={t('models.displayName')}>{(id) => <input id={id} className={inputCls} value={f.display_name} onChange={set('display_name')} />}</Field>
                <Field label={t('models.status')}>
                    {(id) => <select id={id} className={selectCls} value={f.status} onChange={set('status')}>
                        {(['active', 'disabled', 'archived'] as const).map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
                    </select>}
                </Field>
                <Field label={t('models.context')} hint={t('models.emptyUnknown')}>{(id) => <input id={id} type="number" min={1} className={inputCls} value={f.context_window} onChange={set('context_window')} />}</Field>
                <Field label={t('models.maxOutput')} hint={t('models.emptyUnknown')}>{(id) => <input id={id} type="number" min={1} className={inputCls} value={f.max_output_tokens} onChange={set('max_output_tokens')} />}</Field>
                <Field label={t('models.inputPrice')}>{(id) => <input id={id} inputMode="decimal" className={inputCls} value={f.input_price} onChange={set('input_price')} />}</Field>
                <Field label={t('models.outputPrice')}>{(id) => <input id={id} inputMode="decimal" className={inputCls} value={f.output_price} onChange={set('output_price')} />}</Field>
                <Field label={t('models.currency')}>{(id) => <input id={id} maxLength={3} className={inputCls} value={f.currency} onChange={set('currency')} placeholder="USD" />}</Field>
                <Field label={t('models.priceDate')}>{(id) => <input id={id} type="date" className={inputCls} value={f.price_date} onChange={set('price_date')} />}</Field>
                <Field label={t('models.priceSource')}>{(id) => <input id={id} className={inputCls} value={f.price_source} maxLength={300} onChange={set('price_source')} />}</Field>
                <Field label={t('models.priority')}>{(id) => <input id={id} type="number" min={0} className={inputCls} value={f.priority} onChange={set('priority')} />}</Field>
                <Field label={t('models.temperature')} hint={t('models.temperatureHint')}>{(id) => <input id={id} type="number" step="0.1" min={0} max={2} className={inputCls} value={f.temperature} onChange={set('temperature')} />}</Field>
            </div>
            <fieldset className="space-y-1">
                <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('models.capabilities')}</legend>
                <div className="flex flex-wrap gap-4">
                    {CAPS.map((c) => (
                        <label key={c} className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                            <input type="checkbox" className="h-4 w-4 accent-brand" checked={!!caps[c]} onChange={(e) => setCaps({ ...caps, [c]: e.target.checked })} />
                            {t(`caps.${c}`)}
                        </label>
                    ))}
                </div>
            </fieldset>
            <Field label={t('models.notes')}>{(id) => <textarea id={id} rows={2} className={inputCls} value={f.notes} maxLength={1000} onChange={set('notes')} />}</Field>
        </Modal>
    );
}
