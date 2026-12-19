// src/components/admin/ai/AiRouting.tsx
//
// Маршрутизация по назначениям: упорядоченная цепочка моделей (основная +
// резервные), таймаут и лимит токенов на шаг, запрет fallback, политика
// данных (только локальные провайдеры), лимит стоимости запроса.
// Ниже — режим Чубзика и параметры устойчивости.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { aiAdmin, type AiModel, type Route, type RouteStep, type Settings } from '../../../api/aiAdminApi';
import { errorText } from '../../../api/learningAdminApi';
import { getAdminRole } from '../../../utils/auth';
import { Badge, Btn, Field, LoadError, Loading, Modal, Notice, PageHeader, Section, Table, Td } from '../learning/ui';
import { inputCls, selectCls } from '../learning/helpers';
import { useLoad } from './useLoad';

export default function AiRouting() {
    const { t } = useTranslation('adminAi');
    const canEdit = getAdminRole() === 'superadmin';
    const { data, error, loading, reload } = useLoad(() => Promise.all([aiAdmin.routes(), aiAdmin.models(), aiAdmin.settings()]));
    const [editing, setEditing] = useState<Route | null>(null);
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const [routes, models, settings] = data;
    const byId = new Map(models.map((m) => [m.id, m]));

    return (
        <div className="space-y-6">
            <PageHeader title={t('routing.title')} subtitle={t('routing.subtitle')} />
            <Table label={t('routing.title')} head={[t('routing.purpose'), t('routing.status'), t('routing.chain'), t('routing.policy'), '']}>
                {routes.map((r) => (
                    <tr key={r.purpose} data-testid="ai-route-row">
                        <Td className="font-medium">{t(`purposes.${r.purpose}`, { defaultValue: r.label })}</Td>
                        <Td>{r.enabled ? <Badge tone="good">{t('routing.enabled')}</Badge> : <Badge>{t('routing.disabled')}</Badge>}</Td>
                        <Td className="text-xs">
                            {r.chain.length === 0 ? '—' : (
                                <ol className="list-decimal pl-4">
                                    {r.chain.map((s, i) => (
                                        <li key={i}>{byId.get(s.model)?.display_name ?? `#${s.model}`}
                                            {byId.get(s.model)?.status !== 'active' && <span className="ml-1 text-amber-600">({t('routing.inactiveModel')})</span>}
                                        </li>
                                    ))}
                                </ol>
                            )}
                        </Td>
                        <Td className="text-xs space-y-0.5">
                            <div>{r.allow_fallback ? t('routing.fallbackOn') : t('routing.fallbackOff')}</div>
                            <div>{r.allow_external ? t('routing.externalOn') : t('routing.externalOff')}</div>
                            {r.max_cost_per_request && <div>{t('routing.costCap', { value: r.max_cost_per_request })}</div>}
                        </Td>
                        <Td>{canEdit && <Btn small onClick={() => setEditing(r)}>{t('common.edit')}</Btn>}</Td>
                    </tr>
                ))}
            </Table>
            {editing && <RouteForm route={editing} models={models} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
            <SettingsBlock settings={settings} canEdit={canEdit} onSaved={reload} />
        </div>
    );
}

function RouteForm({ route, models, onClose, onSaved }: { route: Route; models: AiModel[]; onClose: () => void; onSaved: () => void }) {
    const { t } = useTranslation('adminAi');
    const [chain, setChain] = useState<RouteStep[]>(route.chain);
    const [enabled, setEnabled] = useState(route.enabled);
    const [fallback, setFallback] = useState(route.allow_fallback);
    const [external, setExternal] = useState(route.allow_external);
    const [cost, setCost] = useState(route.max_cost_per_request ?? '');
    const [err, setErr] = useState<string | null>(null);
    const available = models.filter((m) => m.status === 'active' && !chain.some((s) => s.model === m.id));
    const move = (i: number, d: -1 | 1) => {
        const next = [...chain];
        const [x] = next.splice(i, 1);
        next.splice(i + d, 0, x);
        setChain(next);
    };
    const save = async () => {
        setErr(null);
        try {
            await aiAdmin.putRoute(route.purpose, {
                enabled, chain, allow_fallback: fallback, allow_external: external,
                max_cost_per_request: cost.trim() ? cost.trim() : null,
            });
            onSaved();
        } catch (e) {
            setErr(errorText(e, t('common.actionFailed')));
        }
    };
    return (
        <Modal wide title={t('routing.editTitle', { purpose: t(`purposes.${route.purpose}`, { defaultValue: route.label }) })} onClose={onClose}
               footer={<><Btn onClick={onClose}>{t('common.cancel')}</Btn><Btn variant="primary" onClick={() => void save()}>{t('common.save')}</Btn></>}>
            {err && <Notice tone="bad">{err}</Notice>}
            <label className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-200">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                {t('routing.enableRoute')}
            </label>
            <div className="space-y-2">
                <p className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('routing.chain')}</p>
                {chain.length === 0 && <p className="text-sm text-gray-500">{t('routing.chainEmpty')}</p>}
                {chain.map((s, i) => {
                    const m = models.find((x) => x.id === s.model);
                    return (
                        <div key={s.model} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                            <span className="w-6 text-center text-xs font-bold text-gray-500">{i + 1}</span>
                            <span className="min-w-[10rem] flex-1 text-sm">{m?.display_name ?? `#${s.model}`} {i === 0 ? <Badge tone="info">{t('routing.primary')}</Badge> : <Badge>{t('routing.fallback')}</Badge>}</span>
                            <label className="text-xs text-gray-600 dark:text-gray-300">{t('routing.timeout')}
                                <input type="number" min={1} max={120} className={`${inputCls} ml-1 !w-20 inline-block`} value={s.timeout_s ?? ''}
                                       onChange={(e) => setChain(chain.map((x, j) => j === i ? { ...x, timeout_s: e.target.value ? Number(e.target.value) : undefined } : x))} />
                            </label>
                            <label className="text-xs text-gray-600 dark:text-gray-300">{t('routing.maxTokens')}
                                <input type="number" min={16} max={64000} className={`${inputCls} ml-1 !w-24 inline-block`} value={s.max_tokens ?? ''}
                                       onChange={(e) => setChain(chain.map((x, j) => j === i ? { ...x, max_tokens: e.target.value ? Number(e.target.value) : undefined } : x))} />
                            </label>
                            <Btn small variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('routing.up')}>↑</Btn>
                            <Btn small variant="ghost" disabled={i === chain.length - 1} onClick={() => move(i, 1)} aria-label={t('routing.down')}>↓</Btn>
                            <Btn small variant="danger" onClick={() => setChain(chain.filter((_, j) => j !== i))}>{t('common.remove')}</Btn>
                        </div>
                    );
                })}
                {available.length > 0 && (
                    <select className={selectCls} value="" aria-label={t('routing.addModel')}
                            onChange={(e) => e.target.value && setChain([...chain, { model: Number(e.target.value) }])}>
                        <option value="">{t('routing.addModel')}</option>
                        {available.map((m) => <option key={m.id} value={m.id}>{m.display_name} — {m.connection_name}</option>)}
                    </select>
                )}
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={fallback} onChange={(e) => setFallback(e.target.checked)} />
                {t('routing.allowFallback')}
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={external} onChange={(e) => setExternal(e.target.checked)} />
                {t('routing.allowExternal')}
            </label>
            <Field label={t('routing.maxCost')} hint={t('routing.maxCostHint')}>
                {(id) => <input id={id} inputMode="decimal" className={inputCls} value={cost} onChange={(e) => setCost(e.target.value)} />}
            </Field>
        </Modal>
    );
}

function SettingsBlock({ settings, canEdit, onSaved }: { settings: Settings; canEdit: boolean; onSaved: () => void }) {
    const { t } = useTranslation('adminAi');
    const [assistant, setAssistant] = useState(settings.assistant);
    const [res, setRes] = useState(settings.resilience);
    const [msg, setMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
    const save = async () => {
        setMsg(null);
        try {
            await aiAdmin.putSettings('assistant', assistant);
            await aiAdmin.putSettings('resilience', res);
            setMsg({ tone: 'good', text: t('common.saved') });
            onSaved();
        } catch (e) {
            setMsg({ tone: 'bad', text: errorText(e, t('common.actionFailed')) });
        }
    };
    const numField = (k: keyof typeof res, step = 1) => (
        <Field key={k} label={t(`resilience.${k}`)}>
            {(id) => <input id={id} type="number" step={step} className={inputCls} value={res[k]} disabled={!canEdit}
                            onChange={(e) => setRes({ ...res, [k]: Number(e.target.value) })} />}
        </Field>
    );
    return (
        <>
            <Section title={t('assistant.title')}>
                <p className="text-sm text-gray-500 dark:text-gray-400">{t('assistant.hint')}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t('assistant.mode')}>
                        {(id) => <select id={id} className={selectCls} value={assistant.mode} disabled={!canEdit}
                                         onChange={(e) => setAssistant({ ...assistant, mode: e.target.value as Settings['assistant']['mode'] })}>
                            {(['deterministic', 'hybrid', 'ai', 'off'] as const).map((m) => <option key={m} value={m}>{t(`assistantMode.${m}`)}</option>)}
                        </select>}
                    </Field>
                    <Field label={t('assistant.perTask')}>
                        {(id) => <input id={id} type="number" min={0} max={10} className={inputCls} value={assistant.max_ai_hints_per_task} disabled={!canEdit}
                                        onChange={(e) => setAssistant({ ...assistant, max_ai_hints_per_task: Number(e.target.value) })} />}
                    </Field>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t(`assistantModeHint.${assistant.mode}`)}</p>
            </Section>
            <Section title={t('resilience.title')}>
                <div className="grid gap-3 sm:grid-cols-3">
                    {numField('max_retries')}{numField('backoff_base_s', 0.1)}{numField('backoff_max_s', 0.5)}
                    {numField('breaker_failures')}{numField('breaker_cooldown_s')}{numField('max_chain')}{numField('total_deadline_s')}
                </div>
            </Section>
            {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
            {canEdit && <div><Btn variant="primary" onClick={() => void save()}>{t('common.save')}</Btn></div>}
        </>
    );
}
