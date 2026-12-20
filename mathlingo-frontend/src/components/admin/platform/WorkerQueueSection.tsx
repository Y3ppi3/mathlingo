// src/components/admin/platform/WorkerQueueSection.tsx
//
// «Система» → фоновая генерация Content Studio: живые воркеры (heartbeat в
// Redis), задания по статусам, статистика за 24 ч, текущие и упавшие задания
// с действиями «Повторить» / «Отменить». Только метаданные — без текстов
// промптов и черновиков (docs/AI_CONTENT_STUDIO.md, docs/SYSTEM_HEALTH.md).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { platformAdmin, type QueueItem } from '../../../api/aiAdminApi';
import { Badge, Btn, LoadError, Loading, Notice, Section, Stat, Table, Td } from '../learning/ui';
import { useFormatDate } from '../learning/helpers';
import { useLoad } from '../ai/useLoad';

const secs = (s: number | null) => (s === null ? '—' : s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

export default function WorkerQueueSection() {
    const { t } = useTranslation('adminPlatform');
    const fmt = useFormatDate();
    const { data, error, loading, reload } = useLoad(() => platformAdmin.queue());
    const [busy, setBusy] = useState<number | null>(null);
    const [note, setNote] = useState<{ tone: 'good' | 'bad' | 'info'; text: string } | null>(null);

    const act = async (item: QueueItem, kind: 'retry' | 'cancel') => {
        if (kind === 'cancel' && !window.confirm(t('queue.cancelConfirm', { id: item.id }))) return;
        setBusy(item.id);
        setNote(null);
        try {
            if (kind === 'retry') {
                await platformAdmin.retryItem(item.order_id, item.id);
                setNote({ tone: 'good', text: t('queue.retried', { id: item.id }) });
            } else {
                const r = await platformAdmin.cancelItem(item.order_id, item.id);
                setNote({ tone: 'info', text: r.cancelled ? t('queue.cancelledNow', { id: item.id }) : t('queue.cancelRequested', { id: item.id }) });
            }
            reload();
        } catch (e) {
            setNote({ tone: 'bad', text: e instanceof Error ? e.message : t('common.loadFailed') });
        } finally {
            setBusy(null);
        }
    };

    if (loading && !data) return <Section title={t('queue.title')}><Loading /></Section>;
    if (error || !data) return <Section title={t('queue.title')}><LoadError message={error || t('common.loadFailed')} onRetry={reload} /></Section>;
    const c = data.counts, s24 = data.stats_24h;
    const alive = data.workers.length > 0;
    const ready = data.workers_ready ?? data.workers.filter((w) => (w.state ?? 'unknown') === 'ready').length;

    return (
        <Section title={t('queue.title')} actions={<Btn small onClick={reload}>{t('common.refresh')}</Btn>}>
            {data.attention && (alive
                ? <Notice tone="warn" title={t('queue.notReadyTitle')}>{t('queue.notReadyBody', { n: c.pending })}</Notice>
                : <Notice tone="warn" title={t('queue.noWorkerTitle')}>{t('queue.noWorkerBody', { n: c.pending })}</Notice>)}
            {note && <Notice tone={note.tone}>{note.text}</Notice>}
            <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={alive ? 'good' : 'neutral'}>{alive ? t('queue.workersAlive', { n: data.workers.length }) : t('queue.workersNone')}</Badge>
                {alive && (
                    <Badge tone={ready ? 'good' : 'warn'}>{t('queue.workersReady', { n: ready, total: data.workers.length })}</Badge>
                )}
                {data.workers.map((w) => (
                    <span key={w.id} className="text-xs text-gray-600 dark:text-gray-300" title={w.id}>
                        <code>{w.id.split(':').slice(0, 2).join(':')}</code>
                        {' · '}{t('queue.lastBeat', { s: w.age_s })}
                        {' · '}{w.item_id ? t('queue.busyWith', { id: w.item_id }) : t('queue.idle')}
                        {w.stopping && <> · <Badge tone="warn">{t('queue.stopping')}</Badge></>}
                        {(w.state ?? 'unknown') !== 'ready' && (
                            <> · <Badge tone="warn">{t(`queue.state.${w.state}`, { defaultValue: w.state })}</Badge>
                                {w.detail && <span className="block max-w-xl text-amber-800 dark:text-amber-300" data-testid="worker-detail">{w.detail}</span>}</>
                        )}
                    </span>
                ))}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <Stat value={c.pending} label={t('queue.pending')} tone={data.attention ? 'warn' : undefined} />
                <Stat value={c.processing} label={t('queue.processing')} />
                <Stat value={c.ready} label={t('queue.ready')} tone="good" />
                <Stat value={c.failed} label={t('queue.failed')} tone={c.failed ? 'bad' : undefined} />
                <Stat value={c.cancelled} label={t('queue.cancelled')} />
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('queue.stats24', { finished: s24.finished, ready: s24.ready, failed: s24.failed, cancelled: s24.cancelled, avg: secs(s24.avg_s), max: secs(s24.max_s) })}
                {data.oldest_pending_age_s !== null && <> {t('queue.oldest', { age: secs(data.oldest_pending_age_s) })}</>}
            </p>
            {([['running', data.running], ['failedList', data.failed]] as const).map(([key, rows]) => rows.length > 0 && (
                <Table key={key} label={key === 'running' ? t('queue.running') : t('queue.failedList')} head={['#', t('queue.order'), t('system.status'), t('queue.attempts'), t('queue.when'), t('system.detail'), '']}>
                    {rows.map((i) => (
                        <tr key={i.id}>
                            <Td>{i.id}</Td>
                            <Td>{i.order_id}</Td>
                            <Td><Badge tone={i.status === 'processing' ? 'info' : 'bad'}>{t(`queue.st.${i.status}`, { defaultValue: i.status })}</Badge></Td>
                            <Td>{i.attempts}</Td>
                            <Td className="text-xs">{i.finished_at ? fmt(i.finished_at, true) : i.started_at ? fmt(i.started_at, true) : '—'}</Td>
                            <Td className="max-w-xs text-xs">{i.cancel_requested ? t('queue.cancelPending') : i.failure_reason ?? '—'}</Td>
                            <Td className="text-right">
                                {i.status === 'processing' && !i.cancel_requested && (
                                    <Btn small variant="danger" disabled={busy === i.id} onClick={() => void act(i, 'cancel')}>{t('queue.cancel')}</Btn>
                                )}
                                {i.status !== 'processing' && i.retryable && (
                                    <Btn small disabled={busy === i.id} onClick={() => void act(i, 'retry')}>{t('queue.retry')}</Btn>
                                )}
                            </Td>
                        </tr>
                    ))}
                </Table>
            ))}
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('queue.note')}</p>
        </Section>
    );
}
