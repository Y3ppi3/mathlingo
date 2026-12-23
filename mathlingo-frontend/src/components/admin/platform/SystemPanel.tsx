// src/components/admin/platform/SystemPanel.tsx
//
// «Система» (docs/SYSTEM_HEALTH.md): проверки зависимостей, миграции,
// агрегаты запросов этого процесса, ошибки по классам, сводка AI. Открытие
// страницы не вызывает внешних провайдеров — только локальные проверки.
import { useTranslation } from 'react-i18next';
import { platformAdmin, type SystemCheck } from '../../../api/aiAdminApi';
import { Badge, Btn, LoadError, Loading, Notice, PageHeader, Section, Stat, Table, Td } from '../learning/ui';
import { useFormatDate } from '../learning/helpers';
import { useLoad } from '../ai/useLoad';
import WorkerQueueSection from './WorkerQueueSection';

const TONE: Record<SystemCheck['status'], 'good' | 'warn' | 'bad' | 'neutral'> = {
    ok: 'good', degraded: 'warn', down: 'bad', unknown: 'neutral', not_configured: 'neutral',
};

// Перцентиль по гистограмме: верхняя граница корзины (≈), -1 — «больше 10 с».
const ms = (v: number | null, approx?: boolean) => (v === null ? '—' : v === -1 ? '> 10 s' : `${approx ? '≤ ' : ''}${v} ms`);

const uptime = (s: number) => {
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};

export default function SystemPanel() {
    const { t } = useTranslation('adminPlatform');
    const fmt = useFormatDate();
    const { data, error, loading, reload } = useLoad(() => platformAdmin.system());
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const r = data.requests;
    const down = data.checks.filter((c) => c.status === 'down');
    return (
        <div className="space-y-6 p-4 sm:p-6">
            <PageHeader title={t('system.title')} subtitle={t('system.subtitle')} actions={<Btn onClick={reload}>{t('common.refresh')}</Btn>} />
            {down.length > 0 && <Notice tone="bad" title={t('system.downTitle')}>{down.map((c) => t(`system.check.${c.name}`, { defaultValue: c.name })).join(', ')}</Notice>}
            {data.migrations.up_to_date === false && <Notice tone="warn" title={t('system.migrationsBehind')}>{data.migrations.current} → {data.migrations.head}</Notice>}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat value={data.version} label={t('system.version')} />
                <Stat value={data.environment} label={t('system.environment')} />
                <Stat value={uptime(data.uptime_s)} label={t('system.uptime')} />
                <Stat value={data.migrations.current ?? '—'} label={t('system.migration')} tone={data.migrations.up_to_date === false ? 'warn' : undefined} />
            </div>
            <Section title={t('system.checks')}>
                <Table label={t('system.checks')} head={[t('system.component'), t('system.status'), t('system.detail'), t('system.latency')]}>
                    {data.checks.map((c) => (
                        <tr key={c.name}>
                            <Td className="font-medium">{t(`system.check.${c.name}`, { defaultValue: c.name })}</Td>
                            <Td><Badge tone={TONE[c.status]}>{t(`system.st.${c.status}`)}</Badge></Td>
                            <Td className="text-xs">{c.detail ?? '—'}</Td>
                            <Td className="text-xs">{c.latency_ms !== null ? `${c.latency_ms} ms` : '—'}</Td>
                        </tr>
                    ))}
                </Table>
            </Section>
            <WorkerQueueSection />
            <Section title={t('system.requests', { minutes: Math.round(r.window_s / 60) })}>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <Stat value={r.total} label={t('system.total')} />
                    <Stat value={r.errors_5xx} label="5xx" tone={r.errors_5xx ? 'bad' : undefined} />
                    <Stat value={r.errors_4xx} label="4xx" />
                    <Stat value={ms(r.p50_ms, r.approximate)} label="p50" />
                    <Stat value={ms(r.p95_ms, r.approximate)} label="p95" />
                </div>
                {r.slowest.length > 0 && (
                    <Table label={t('system.slowest')} head={[t('system.path'), 'p95', t('system.count')]}>
                        {r.slowest.map((s) => <tr key={s.path}><Td><code className="text-xs">{s.path}</code></Td><Td>{ms(s.p95_ms, r.approximate)}</Td><Td>{s.count}</Td></tr>)}
                    </Table>
                )}
                <p className="text-xs text-gray-500 dark:text-gray-400">
                    {r.source === 'process' ? t('system.sourceProcess', { started: fmt(data.started_at, true) }) : t('system.sourceShared')}
                    {r.partial && <> {t('system.sourcePartial')}</>}
                </p>
            </Section>
            <Section title={t('system.errors')}>
                {Object.keys(data.errors_by_class).length === 0 ? <p className="text-sm text-gray-500 dark:text-gray-400">{t('system.noErrors')}</p> : (
                    <ul className="text-sm text-gray-700 dark:text-gray-300">
                        {Object.entries(data.errors_by_class).map(([k, v]) => <li key={k}><code>{k}</code>: {v}</li>)}
                    </ul>
                )}
                {(data.recent_errors?.length ?? 0) > 0 && (
                    <Table label={t('system.recentErrors')} head={[t('system.when'), t('system.errorClass'), t('system.path'), 'request id']}>
                        {data.recent_errors!.map((e, i) => (
                            <tr key={`${e.ts}-${i}`}>
                                <Td className="text-xs">{fmt(new Date(e.ts * 1000).toISOString(), true)}</Td>
                                <Td><code className="text-xs">{e.class}</code></Td>
                                <Td><code className="text-xs">{e.path || '—'}</code></Td>
                                <Td><code className="text-xs">{e.request_id ?? '—'}</code></Td>
                            </tr>
                        ))}
                    </Table>
                )}
                <p className="text-xs text-gray-500 dark:text-gray-400">{t('system.errorsNote')}</p>
            </Section>
            <Section title={t('system.ai')}>
                {data.ai.unavailable && <Notice tone="warn">{t('system.aiUnavailable')}</Notice>}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <Stat value={data.ai.connections_failing} label={t('system.aiFailing')} tone={data.ai.connections_failing ? 'warn' : undefined} />
                    <Stat value={data.ai.open_breakers} label={t('system.aiBreakers')} tone={data.ai.open_breakers ? 'warn' : undefined} />
                    <Stat value={data.ai.last_24h_errors} label={t('system.aiErrors')} />
                    {data.ai.last_24h_ok !== undefined && <>
                        <Stat value={data.ai.last_24h_ok} label={t('system.aiOk')} />
                        <Stat value={`${data.ai.last_24h_input_tokens ?? 0} / ${data.ai.last_24h_output_tokens ?? 0}`} label={t('system.aiTokens')} />
                        <Stat value={data.ai.last_24h_cost?.length ? data.ai.last_24h_cost.map((c) => `${Number(c.amount).toFixed(4)} ${c.currency}`).join(' + ') : '—'}
                              label={t('system.aiCost')} />
                    </>}
                </div>
                {(data.ai.last_24h_cost_unknown ?? 0) > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{t('system.aiCostUnknown', { n: data.ai.last_24h_cost_unknown })}</p>}
                <p className="text-xs text-gray-500 dark:text-gray-400">{t('system.aiNote')}</p>
            </Section>
        </div>
    );
}
