// src/components/admin/platform/FeedbackInboxPanel.tsx
//
// Входящие отзывы: фильтры, статус и приоритет, внутренние заметки и ответ
// ученику (уходит уведомлением). Текст отзыва — пользовательский ввод:
// выводится только как текст.
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { platformAdmin, type FeedbackItem } from '../../../api/aiAdminApi';
import { errorText } from '../../../api/learningAdminApi';
import { Badge, Btn, Empty, Field, LoadError, Loading, Modal, Notice, PageHeader, Table, Td } from '../learning/ui';
import { inputCls, selectCls, useFormatDate } from '../learning/helpers';
import { useLoad } from '../ai/useLoad';

const CATEGORIES = ['math_error', 'game_error', 'technical', 'bad_hint', 'ui', 'translation', 'suggestion'] as const;
const STATUSES = ['new', 'in_progress', 'resolved', 'rejected', 'duplicate'] as const;
const PRIORITIES = ['low', 'normal', 'high', 'critical'] as const;
const PRIORITY_TONE = { low: 'neutral', normal: 'info', high: 'warn', critical: 'bad' } as const;

export default function FeedbackInboxPanel() {
    const { t } = useTranslation('adminPlatform');
    const fmt = useFormatDate();
    const [status, setStatus] = useState('new');
    const [category, setCategory] = useState('');
    const [page, setPage] = useState(1);
    const { data, error, loading, reload } = useLoad(
        () => platformAdmin.feedback({ status: status || undefined, category: category || undefined, page, page_size: 30 }),
        [status, category, page]);
    const [openId, setOpenId] = useState<number | null>(null);
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const pages = Math.max(1, Math.ceil(data.total / data.page_size));
    return (
        <div className="space-y-4 p-4 sm:p-6">
            <PageHeader title={t('feedback.title')} subtitle={t('feedback.subtitle')} actions={<Btn onClick={reload}>{t('common.refresh')}</Btn>} />
            <div className="flex flex-wrap gap-3">
                <Field label={t('feedback.status')}>
                    {(id) => <select id={id} className={selectCls} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                        <option value="">{t('common.all')}</option>
                        {STATUSES.map((s) => <option key={s} value={s}>{t(`feedback.st.${s}`)} ({data.counts[s] ?? 0})</option>)}
                    </select>}
                </Field>
                <Field label={t('feedback.category')}>
                    {(id) => <select id={id} className={selectCls} value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
                        <option value="">{t('common.all')}</option>
                        {CATEGORIES.map((c) => <option key={c} value={c}>{t(`feedback.cat.${c}`)}</option>)}
                    </select>}
                </Field>
            </div>
            {data.items.length === 0 ? <Empty title={t('feedback.empty')} /> : (
                <Table label={t('feedback.title')} head={[t('feedback.when'), t('feedback.category'), t('feedback.message'), t('feedback.priority'), t('feedback.status'), '']}>
                    {data.items.map((f) => (
                        <tr key={f.id}>
                            <Td className="text-xs whitespace-nowrap">{fmt(f.created_at, true)}</Td>
                            <Td className="text-xs">{t(`feedback.cat.${f.category}`, { defaultValue: f.category })}</Td>
                            <Td className="max-w-md truncate text-sm" title={f.message}>{f.message}</Td>
                            <Td>{f.priority && <Badge tone={PRIORITY_TONE[f.priority as keyof typeof PRIORITY_TONE] ?? 'neutral'}>{t(`feedback.pr.${f.priority}`, { defaultValue: f.priority })}</Badge>}</Td>
                            <Td><Badge>{t(`feedback.st.${f.status}`, { defaultValue: f.status })}</Badge></Td>
                            <Td><Btn small onClick={() => setOpenId(f.id)}>{t('common.open')}</Btn></Td>
                        </tr>
                    ))}
                </Table>
            )}
            <div className="flex items-center justify-end gap-2 text-sm text-gray-600 dark:text-gray-300">
                <Btn small disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('common.prev')}</Btn>
                <span>{page} / {pages}</span>
                <Btn small disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('common.next')}</Btn>
            </div>
            {openId !== null && <FeedbackDetail id={openId} onClose={() => { setOpenId(null); reload(); }} />}
        </div>
    );
}

function FeedbackDetail({ id, onClose }: { id: number; onClose: () => void }) {
    const { t } = useTranslation('adminPlatform');
    const fmt = useFormatDate();
    const { data, error, loading, reload, setData } = useLoad(() => platformAdmin.feedbackDetail(id), [id]);
    const [note, setNote] = useState('');
    const [reply, setReply] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const run = async (fn: () => Promise<FeedbackItem>) => {
        setErr(null);
        try {
            setData(await fn());
        } catch (e) {
            setErr(errorText(e, t('common.actionFailed')));
        }
    };
    return (
        <Modal wide title={t('feedback.detailTitle', { id })} onClose={onClose}>
            {loading && !data ? <Loading /> : error || !data ? <LoadError message={error || t('common.loadFailed')} onRetry={reload} /> : (
                <>
                    {err && <Notice tone="bad">{err}</Notice>}
                    <p className="whitespace-pre-wrap text-sm text-gray-800 dark:text-gray-100">{data.message}</p>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
                        <dt>{t('feedback.category')}</dt><dd>{t(`feedback.cat.${data.category}`, { defaultValue: data.category })}</dd>
                        {data.ref_type && <><dt>{t('feedback.ref')}</dt><dd>{data.ref_type} #{data.ref_id}</dd></>}
                        {Object.entries(data.context).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{String(v)}</dd></Fragment>)}
                    </dl>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label={t('feedback.status')}>
                            {(fid) => <select id={fid} className={selectCls} value={data.status} onChange={(e) => void run(() => platformAdmin.updateFeedback(id, { status: e.target.value }))}>
                                {STATUSES.map((s) => <option key={s} value={s}>{t(`feedback.st.${s}`)}</option>)}
                            </select>}
                        </Field>
                        <Field label={t('feedback.priority')}>
                            {(fid) => <select id={fid} className={selectCls} value={data.priority ?? 'normal'} onChange={(e) => void run(() => platformAdmin.updateFeedback(id, { priority: e.target.value }))}>
                                {PRIORITIES.map((p) => <option key={p} value={p}>{t(`feedback.pr.${p}`)}</option>)}
                            </select>}
                        </Field>
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{t('feedback.statusNotifies')}</p>
                    <ul className="space-y-1 text-xs text-gray-600 dark:text-gray-300">
                        {(data.events ?? []).map((ev, i) => (
                            <li key={i}>
                                <span className="text-gray-400">{fmt(ev.created_at, true)}</span> · {t(`feedback.ev.${ev.kind}`, { defaultValue: ev.kind })}
                                {typeof ev.payload.text === 'string' && <span className="whitespace-pre-wrap">: {ev.payload.text}</span>}
                                {typeof ev.payload.to === 'string' && <span>: {ev.payload.to}</span>}
                            </li>
                        ))}
                    </ul>
                    <Field label={reply ? t('feedback.replyLabel') : t('feedback.noteLabel')}>
                        {(fid) => <textarea id={fid} rows={3} maxLength={2000} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />}
                    </Field>
                    <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                        <input type="checkbox" className="h-4 w-4 accent-brand" checked={reply} onChange={(e) => setReply(e.target.checked)} />
                        {t('feedback.sendToUser')}
                    </label>
                    <div>
                        <Btn variant="primary" disabled={!note.trim()} onClick={() => void run(async () => {
                            const r = await platformAdmin.addFeedbackNote(id, { text: note.trim(), reply });
                            setNote('');
                            return r;
                        })}>{reply ? t('feedback.sendReply') : t('feedback.addNote')}</Btn>
                    </div>
                </>
            )}
        </Modal>
    );
}
