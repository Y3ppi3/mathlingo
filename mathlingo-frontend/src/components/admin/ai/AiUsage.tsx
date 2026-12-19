// src/components/admin/ai/AiUsage.tsx
//
// «Расходы и лимиты». Токены и стоимость — только то, что сообщил провайдер
// (стоимость считается по ценам реестра, если они заданы); запросы без
// данных об использовании и с неизвестной ценой показаны отдельными
// счётчиками, а не нулём. Тестовые запросы — отдельные строки.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { aiAdmin, type Limits } from '../../../api/aiAdminApi';
import { errorText } from '../../../api/learningAdminApi';
import { Badge, Btn, Field, LoadError, Loading, Notice, PageHeader, Section, Table, Td } from '../learning/ui';
import { inputCls, selectCls } from '../learning/helpers';
import { useLoad } from './useLoad';

const GROUPS = ['provider', 'model', 'purpose', 'day'] as const;
const NUM_LIMITS = ['global_daily_requests', 'global_monthly_requests', 'per_user_daily_requests', 'per_admin_daily_requests',
    'max_input_chars', 'max_output_tokens', 'max_concurrency', 'playground_max_models'] as const;

export default function AiUsage() {
    const { t } = useTranslation('adminAi');
    const [days, setDays] = useState(7);
    const [group, setGroup] = useState<(typeof GROUPS)[number]>('provider');
    const { data, error, loading, reload } = useLoad(() => aiAdmin.usage(days, group), [days, group]);
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    return (
        <div className="space-y-6">
            <PageHeader title={t('usage.title')} subtitle={t('usage.subtitle')} />
            <div className="flex flex-wrap gap-3">
                <Field label={t('usage.period')}>
                    {(id) => <select id={id} className={selectCls} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                        {[1, 7, 30, 90].map((d) => <option key={d} value={d}>{t('usage.days', { n: d })}</option>)}
                    </select>}
                </Field>
                <Field label={t('usage.groupBy')}>
                    {(id) => <select id={id} className={selectCls} value={group} onChange={(e) => setGroup(e.target.value as typeof group)}>
                        {GROUPS.map((g) => <option key={g} value={g}>{t(`usage.group.${g}`)}</option>)}
                    </select>}
                </Field>
            </div>
            {data.rows.length === 0 ? <Notice tone="info">{t('usage.empty')}</Notice> : (
                <Table label={t('usage.title')} head={[t(`usage.group.${group}`), t('usage.attempts'), t('usage.errors'), t('usage.tokens'),
                    t('usage.cost'), t('usage.latency')]}>
                    {data.rows.map((r, i) => (
                        <tr key={i}>
                            <Td>{r.key ?? '—'} {r.is_test && <Badge tone="warn">{t('testing.testAdapter')}</Badge>}</Td>
                            <Td>{r.attempts} <span className="text-xs text-gray-500">({r.ok} ok)</span></Td>
                            <Td>{r.errors}</Td>
                            <Td className="text-xs">
                                {r.input_tokens_reported ?? '—'} / {r.output_tokens_reported ?? '—'}
                                {r.ok_without_usage > 0 && <div className="text-amber-700 dark:text-amber-300">{t('usage.noUsage', { n: r.ok_without_usage })}</div>}
                            </Td>
                            <Td className="text-xs">
                                {r.cost !== null ? `${r.cost} ${r.currency ?? ''}` : '—'}
                                {r.ok_cost_unknown > 0 && <div className="text-amber-700 dark:text-amber-300">{t('usage.costUnknown', { n: r.ok_cost_unknown })}</div>}
                            </Td>
                            <Td>{r.avg_latency_ms !== null ? `${r.avg_latency_ms} ms` : '—'}</Td>
                        </tr>
                    ))}
                </Table>
            )}
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('usage.note')}</p>
            <Section title={t('usage.counters')}>
                <ul className="grid gap-2 text-sm sm:grid-cols-2">
                    {Object.entries(data.counters).map(([k, c]) => (
                        <li key={k} className="rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                            <code className="text-xs">{k}</code>
                            <div className="text-gray-700 dark:text-gray-200">{t('usage.counterLine', { requests: c.requests, reserved: c.reserved_requests, cost: c.cost_charged })}</div>
                        </li>
                    ))}
                </ul>
            </Section>
            <LimitsForm limits={data.limits} onSaved={reload} />
        </div>
    );
}

function LimitsForm({ limits, onSaved }: { limits: Limits; onSaved: () => void }) {
    const { t } = useTranslation('adminAi');
    const [f, setF] = useState<Limits>(limits);
    const [msg, setMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
    const save = async () => {
        setMsg(null);
        try {
            await aiAdmin.putSettings('limits', f);
            setMsg({ tone: 'good', text: t('common.saved') });
            onSaved();
        } catch (e) {
            setMsg({ tone: 'bad', text: errorText(e, t('common.actionFailed')) });
        }
    };
    const cost = (k: 'global_daily_cost' | 'global_monthly_cost') => (
        <Field label={t(`limits.${k}`)} hint={t('limits.emptyNoLimit')}>
            {(id) => <input id={id} inputMode="decimal" className={inputCls} value={f[k] ?? ''}
                            onChange={(e) => setF({ ...f, [k]: e.target.value.trim() === '' ? null : Number(e.target.value) })} />}
        </Field>
    );
    return (
        <Section title={t('limits.title')}>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('limits.hint')}</p>
            <div className="grid gap-3 sm:grid-cols-3">
                {NUM_LIMITS.map((k) => (
                    <Field key={k} label={t(`limits.${k}`)}>
                        {(id) => <input id={id} type="number" min={0} className={inputCls} value={f[k]} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} />}
                    </Field>
                ))}
                {cost('global_daily_cost')}{cost('global_monthly_cost')}
                <Field label={t('limits.currency')}>
                    {(id) => <input id={id} maxLength={3} className={inputCls} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} />}
                </Field>
            </div>
            {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
            <div><Btn variant="primary" onClick={() => void save()}>{t('common.save')}</Btn></div>
        </Section>
    );
}
