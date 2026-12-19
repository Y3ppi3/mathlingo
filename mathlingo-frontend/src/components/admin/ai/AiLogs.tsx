// src/components/admin/ai/AiLogs.tsx
//
// Журнал запросов: только метаданные (назначение, модель, статус, задержка,
// токены, стоимость, псевдоним инициатора). Тексты промптов и ответов не
// хранятся — их здесь нет по построению.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { aiAdmin } from '../../../api/aiAdminApi';
import { Badge, Btn, Empty, Field, LoadError, Loading, PageHeader, Table, Td } from '../learning/ui';
import { selectCls, useFormatDate } from '../learning/helpers';
import { useLoad } from './useLoad';

const PAGE = 50;

export default function AiLogs() {
    const { t } = useTranslation('adminAi');
    const fmt = useFormatDate();
    const [page, setPage] = useState(1);
    const [status, setStatus] = useState('');
    const [purpose, setPurpose] = useState('');
    const { data, error, loading, reload } = useLoad(
        () => Promise.all([aiAdmin.logs({ page, page_size: PAGE, status: status || undefined, purpose: purpose || undefined }), aiAdmin.catalog()]),
        [page, status, purpose]);
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const [logs, cat] = data;
    const pages = Math.max(1, Math.ceil(logs.total / PAGE));
    return (
        <div className="space-y-4">
            <PageHeader title={t('logs.title')} subtitle={t('logs.subtitle')} actions={<Btn onClick={reload}>{t('common.refresh')}</Btn>} />
            <div className="flex flex-wrap gap-3">
                <Field label={t('logs.status')}>
                    {(id) => <select id={id} className={selectCls} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                        <option value="">{t('common.all')}</option>
                        {(['ok', 'error', 'denied', 'skipped'] as const).map((s) => <option key={s} value={s}>{t(`logs.st.${s}`)}</option>)}
                    </select>}
                </Field>
                <Field label={t('routing.purpose')}>
                    {(id) => <select id={id} className={selectCls} value={purpose} onChange={(e) => { setPurpose(e.target.value); setPage(1); }}>
                        <option value="">{t('common.all')}</option>
                        {[...Object.keys(cat.purposes), 'playground'].map((p) => <option key={p} value={p}>{t(`purposes.${p}`, { defaultValue: p })}</option>)}
                    </select>}
                </Field>
            </div>
            {logs.items.length === 0 ? <Empty title={t('logs.empty')} /> : (
                <Table label={t('logs.title')} head={[t('logs.time'), t('routing.purpose'), t('models.model'), t('logs.status'), t('testing.latency'),
                    t('usage.tokens'), t('usage.cost'), t('logs.actor')]}>
                    {logs.items.map((l) => (
                        <tr key={l.id}>
                            <Td className="text-xs whitespace-nowrap">{fmt(l.created_at, true)}<div className="text-gray-400" title={t('logs.requestId')}>{l.request_id?.slice(0, 12) ?? ''}</div></Td>
                            <Td className="text-xs">{t(`purposes.${l.purpose}`, { defaultValue: l.purpose })}{l.hop > 0 && <div className="text-gray-500">{t('logs.hop', { n: l.hop + 1 })}</div>}</Td>
                            <Td className="text-xs">{l.provider ?? '—'}<div className="text-gray-500">{l.model ?? ''}</div></Td>
                            <Td>
                                <Badge tone={l.status === 'ok' ? 'good' : l.status === 'error' ? 'bad' : 'warn'}>{t(`logs.st.${l.status}`, { defaultValue: l.status })}</Badge>
                                {l.is_test && <Badge tone="warn">{t('testing.testAdapter')}</Badge>}
                                {l.error_kind && <div className="text-xs text-gray-500" title={l.error_message ?? ''}>{l.error_kind}</div>}
                            </Td>
                            <Td className="text-xs">{l.latency_ms !== null ? `${l.latency_ms} ms` : '—'}</Td>
                            <Td className="text-xs">{l.input_tokens ?? '—'} / {l.output_tokens ?? '—'}</Td>
                            <Td className="text-xs">{l.cost_known && l.cost !== null ? `${l.cost} ${l.currency ?? ''}` : '—'}</Td>
                            <Td className="text-xs"><code>{l.actor_kind ?? ''} {l.actor_ref ?? ''}</code></Td>
                        </tr>
                    ))}
                </Table>
            )}
            <div className="flex items-center justify-between text-sm text-gray-600 dark:text-gray-300">
                <span>{t('logs.total', { n: logs.total })}</span>
                <div className="flex gap-2">
                    <Btn small disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('common.prev')}</Btn>
                    <span>{page} / {pages}</span>
                    <Btn small disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('common.next')}</Btn>
                </div>
            </div>
        </div>
    );
}
