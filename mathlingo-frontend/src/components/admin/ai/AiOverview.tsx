// src/components/admin/ai/AiOverview.tsx — сводка: шифрование, подключения,
// маршруты, режим Чубзика, запросы за сутки (только реальные провайдеры).
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { aiAdmin } from '../../../api/aiAdminApi';
import { Badge, LoadError, Loading, Notice, Section, Stat, Table, Td } from '../learning/ui';
import { useLoad } from './useLoad';

export default function AiOverview() {
    const { t } = useTranslation('adminAi');
    const { data, error, loading, reload } = useLoad(() => Promise.all([aiAdmin.overview(), aiAdmin.catalog()]));
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const [ov, cat] = data;
    const h = ov.last_24h;
    return (
        <div className="space-y-6">
            {!ov.secrets.configured && (
                <Notice tone="warn" title={t('overview.noEncryptionTitle')}>
                    {t('overview.noEncryptionText')}
                    {ov.secrets.error && <span className="block text-xs mt-1">{ov.secrets.error}</span>}
                </Notice>
            )}
            {ov.assistant.mode !== 'deterministic' && !Object.values(ov.routes).some((r) => r.enabled) && (
                <Notice tone="warn" title={t('overview.modeWithoutRoute')} />
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat value={ov.connections.active} label={t('overview.activeConnections')} />
                <Stat value={ov.connections.failing} label={t('overview.failingConnections')} tone={ov.connections.failing ? 'warn' : undefined} />
                <Stat value={h.attempts} label={t('overview.attempts24h')} />
                <Stat value={h.errors} label={t('overview.errors24h')} tone={h.errors ? 'warn' : undefined} />
                <Stat value={h.avg_latency_ms !== null ? `${h.avg_latency_ms} ms` : '—'} label={t('overview.avgLatency')} />
                <Stat value={ov.open_breakers.length} label={t('overview.openBreakers')} tone={ov.open_breakers.length ? 'bad' : undefined} />
                <Stat value={<span className="text-base break-words sm:text-lg">{t(`assistantMode.${ov.assistant.mode}`)}</span>} label={t('overview.assistantMode')} />
                <Stat value={h.test_attempts} label={t('overview.testAttempts')} />
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('overview.realOnly')}</p>

            <Section title={t('overview.routesTitle')} actions={<Link to="../routing" className="text-sm font-semibold text-brand hover:underline">{t('overview.configure')}</Link>}>
                <Table head={[t('routing.purpose'), t('routing.status'), t('routing.steps')]}>
                    {Object.entries(cat.purposes).map(([key, label]) => {
                        const r = ov.routes[key];
                        return (
                            <tr key={key}>
                                <Td>{t(`purposes.${key}`, { defaultValue: label })}</Td>
                                <Td>{r?.enabled ? <Badge tone="good">{t('routing.enabled')}</Badge> : <Badge>{t('routing.disabled')}</Badge>}</Td>
                                <Td>{r?.steps ?? 0}</Td>
                            </tr>
                        );
                    })}
                </Table>
            </Section>
            <Section title={t('overview.securityTitle')}>
                <ul className="list-disc space-y-1 pl-5 text-sm text-gray-600 dark:text-gray-300">
                    <li>{ov.secrets.configured ? t('overview.encryptionOn', { version: ov.secrets.active_version }) : t('overview.encryptionOff')}</li>
                    <li>{cat.local_mode ? t('overview.localOn') : t('overview.localOff')}</li>
                    <li>{t('overview.noPaidOnOpen')}</li>
                </ul>
            </Section>
        </div>
    );
}
