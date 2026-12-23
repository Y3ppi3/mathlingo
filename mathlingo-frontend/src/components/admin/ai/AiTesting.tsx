// src/components/admin/ai/AiTesting.tsx
//
// «Тестирование»: Playground — один промпт или математический набор на
// нескольких моделях. Перед запуском — оценка стоимости; запрос к реальным
// провайдерам только после явного подтверждения. Ответы тестового адаптера
// помечены и не выдаются за реальные. Текст модели выводится как текст.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { aiAdmin, aiPlayground, type Estimate, type PlaygroundRun, type PlaygroundRunInput } from '../../../api/aiAdminApi';
import { errorText } from '../../../api/learningAdminApi';
import { Badge, Btn, Field, LoadError, Loading, Modal, Notice, PageHeader, Section, Table, Td } from '../learning/ui';
import { inputCls } from '../learning/helpers';
import { useLoad } from './useLoad';

export default function AiTesting() {
    const { t } = useTranslation('adminAi');
    const { data, error, loading, reload } = useLoad(() => Promise.all([aiAdmin.models(), aiPlayground.suites()]));
    const [selected, setSelected] = useState<number[]>([]);
    const [mode, setMode] = useState<'prompt' | 'math'>('math');
    const [system, setSystem] = useState('');
    const [prompt, setPrompt] = useState('');
    const [items, setItems] = useState<string[]>([]);
    const [maxTokens, setMaxTokens] = useState(600);
    const [estimate, setEstimate] = useState<Estimate | null>(null);
    const [running, setRunning] = useState(false);
    const [run, setRun] = useState<PlaygroundRun | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [open, setOpen] = useState<number | null>(null);
    const abort = useRef<AbortController | null>(null);
    const token = useRef<string | null>(null);
    const [stopping, setStopping] = useState(false);

    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const [models, suites] = data;
    const active = models.filter((m) => m.status === 'active');
    const suite = suites[0];

    const body = (): PlaygroundRunInput => ({
        model_ids: selected, max_tokens: maxTokens, system: system || undefined,
        ...(mode === 'math' ? { suite: 'math' as const, items: items.length ? items : undefined } : { prompt }),
    });
    const prepare = async () => {
        setErr(null);
        try {
            setEstimate(await aiPlayground.estimate(body()));
        } catch (e) {
            setErr(errorText(e, t('common.actionFailed')));
        }
    };
    const start = async (confirm: boolean) => {
        setEstimate(null);
        setRunning(true);
        setErr(null);
        setStopping(false);
        abort.current = new AbortController();
        token.current = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '');
        try {
            setRun(await aiPlayground.run({ ...body(), confirm_cost: confirm, run_token: token.current }, abort.current.signal));
        } catch (e) {
            if (!abort.current.signal.aborted) setErr(errorText(e, t('common.actionFailed')));
        } finally {
            setRunning(false);
            setStopping(false);
        }
    };
    // Остановка на сервере: несделанные ячейки пропускаются, уже отправленный
    // провайдеру запрос дожидается ответа (он мог быть оплачен) и сохраняется с
    // пометкой. Если сервер недоступен — разрываем ожидание ответа в браузере.
    const stop = async () => {
        setStopping(true);
        try {
            if (token.current) await aiPlayground.cancel(token.current);
        } catch {
            abort.current?.abort();
        }
    };
    const canRun = selected.length > 0 && (mode === 'math' || prompt.trim().length > 0) && !running;

    return (
        <div className="space-y-5">
            <PageHeader title={t('testing.title')} subtitle={t('testing.subtitle')} />
            {active.length === 0 && <Notice tone="info">{t('testing.noModels')}</Notice>}
            <Section title={t('testing.models')}>
                <div className="flex flex-wrap gap-3">
                    {active.map((m) => (
                        <label key={m.id} className="inline-flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-1.5 text-sm dark:border-gray-700 dark:text-gray-200">
                            <input type="checkbox" className="h-4 w-4 accent-brand" checked={selected.includes(m.id)}
                                   onChange={(e) => setSelected(e.target.checked ? [...selected, m.id] : selected.filter((x) => x !== m.id))} />
                            {m.display_name}
                            <span className="text-xs text-gray-500 dark:text-gray-400">{m.connection_name}</span>
                            {m.provider === 'mock' && <Badge tone="warn">{t('testing.testAdapter')}</Badge>}
                            {!m.price_known && m.provider !== 'mock' && <Badge>{t('testing.priceUnknown')}</Badge>}
                        </label>
                    ))}
                </div>
            </Section>
            <Section title={t('testing.task')}>
                <div role="radiogroup" aria-label={t('testing.task')} className="flex gap-4 text-sm text-gray-700 dark:text-gray-300">
                    {(['math', 'prompt'] as const).map((m) => (
                        <label key={m} className="inline-flex items-center gap-2">
                            <input type="radio" name="pg-mode" className="accent-brand" checked={mode === m} onChange={() => setMode(m)} />
                            {t(`testing.mode.${m}`)}
                        </label>
                    ))}
                </div>
                {mode === 'math' && suite && (
                    <>
                        <p className="text-xs text-gray-500 dark:text-gray-400">{t('testing.mathHint')}</p>
                        <div className="flex flex-wrap gap-2">
                            {suite.items.map((it) => (
                                <label key={it.id} title={it.prompt} className="inline-flex items-center gap-1.5 text-xs text-gray-700 dark:text-gray-300">
                                    <input type="checkbox" className="h-3.5 w-3.5 accent-brand" checked={items.includes(it.id)}
                                           onChange={(e) => setItems(e.target.checked ? [...items, it.id] : items.filter((x) => x !== it.id))} />
                                    {it.topic} <code className="text-gray-400">{it.id}</code>
                                </label>
                            ))}
                        </div>
                        <p className="text-xs text-gray-500 dark:text-gray-400">{t('testing.allItemsIfNone', { n: suite.items.length })}</p>
                    </>
                )}
                <Field label={t('testing.system')}>
                    {(id) => <textarea id={id} rows={2} maxLength={8000} className={inputCls} value={system} onChange={(e) => setSystem(e.target.value)} />}
                </Field>
                {mode === 'prompt' && (
                    <Field label={t('testing.prompt')}>
                        {(id) => <textarea id={id} rows={4} maxLength={8000} className={inputCls} value={prompt} onChange={(e) => setPrompt(e.target.value)} />}
                    </Field>
                )}
                <Field label={t('testing.maxTokens')}>
                    {(id) => <input id={id} type="number" min={16} max={4000} className={`${inputCls} !w-32`} value={maxTokens} onChange={(e) => setMaxTokens(Number(e.target.value) || 600)} />}
                </Field>
                <div className="flex gap-2">
                    <Btn variant="primary" disabled={!canRun} onClick={() => void prepare()}>{t('testing.run')}</Btn>
                    {running && <Btn disabled={stopping} onClick={() => void stop()}>{stopping ? t('testing.stopping') : t('testing.stop')}</Btn>}
                </div>
                {running && <p role="status" className="text-sm text-gray-500 dark:text-gray-400">{stopping ? t('testing.stoppingNote') : t('testing.running')}</p>}
                {err && <Notice tone="bad">{err}</Notice>}
            </Section>

            {estimate && (
                <Modal title={t('testing.confirmTitle')} onClose={() => setEstimate(null)}
                       footer={<><Btn onClick={() => setEstimate(null)}>{t('common.cancel')}</Btn>
                           <Btn variant="primary" onClick={() => void start(estimate.needs_confirmation)}>
                               {estimate.needs_confirmation ? t('testing.confirmPaid') : t('testing.run')}
                           </Btn></>}>
                    <p className="text-sm text-gray-700 dark:text-gray-300">{t('testing.requests', { n: estimate.requests })}</p>
                    <ul className="text-sm text-gray-600 dark:text-gray-300 list-disc pl-5">
                        {estimate.models.map((m) => (
                            <li key={m.model_id}>{m.name}: {m.is_test ? t('testing.free') : m.estimate !== null ? `≈ ${m.estimate} ${m.currency ?? ''}` : t('testing.priceUnknown')}</li>
                        ))}
                    </ul>
                    {estimate.unknown_price.length > 0 && <Notice tone="warn">{t('testing.unknownPriceWarn', { models: estimate.unknown_price.join(', ') })}</Notice>}
                    {estimate.needs_confirmation && <Notice tone="warn">{t('testing.paidWarn')}</Notice>}
                    <p className="text-xs text-gray-500 dark:text-gray-400">{t('testing.estimateNote')}</p>
                </Modal>
            )}

            {run && (
                <Section title={t('testing.results')}>
                    {run.cancelled && <Notice tone="warn">{t('testing.cancelledNote', { n: run.skipped ?? 0 })}</Notice>}
                    <Table label={t('testing.results')} head={[t('models.model'), t('testing.correct'), t('testing.format'), t('testing.errors'),
                        t('testing.latency'), t('testing.tokens'), t('testing.cost')]}>
                        {run.summary.map((s) => (
                            <tr key={s.model_id}>
                                <Td className="font-medium">{s.model} {s.is_test && <Badge tone="warn">{t('testing.testAdapter')}</Badge>}</Td>
                                <Td>{s.checked ? `${s.math_correct}/${s.checked}${s.math_unparsed ? ` (${t('testing.unparsed', { n: s.math_unparsed })})` : ''}` : '—'}</Td>
                                <Td>{s.checked ? `${s.format_ok}/${s.checked}` : '—'}</Td>
                                <Td>{s.errors}</Td>
                                <Td>{s.avg_latency_ms !== null ? `${s.avg_latency_ms} ms` : '—'}</Td>
                                <Td className="text-xs">{s.input_tokens ?? '—'} / {s.output_tokens ?? '—'}</Td>
                                <Td className="text-xs">{s.cost ?? '—'}{s.cost_unknown ? ` (${t('testing.costUnknownCount', { n: s.cost_unknown })})` : ''}</Td>
                            </tr>
                        ))}
                    </Table>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{t('testing.checkNote')}</p>
                    <ul className="space-y-2">
                        {run.cells.map((c, i) => (
                            <li key={i} className="rounded-lg border border-gray-200 p-3 text-sm dark:border-gray-700">
                                <button type="button" className="flex w-full flex-wrap items-center gap-2 text-left" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                                    <span className="font-medium text-gray-800 dark:text-gray-100">{c.model}</span>
                                    {c.item && <code className="text-xs text-gray-500">{c.item}</code>}
                                    {c.is_test && <Badge tone="warn">{t('testing.testAdapter')}</Badge>}
                                    {c.after_cancel && <Badge tone="warn">{t('testing.afterCancel')}</Badge>}
                                    {c.skipped ? <Badge tone="neutral">{t('testing.skipped')}</Badge>
                                        : c.error === 'cancelled' ? <Badge tone="warn">{t('testing.stoppedCell')}</Badge>
                                        : !c.ok ? <Badge tone="bad">{t('testing.failed')}: {c.error}</Badge>
                                        : c.check ? (c.check.correct === true ? <Badge tone="good">{t('testing.right')}</Badge>
                                            : c.check.correct === null ? <Badge tone="warn">{t('testing.unparsedOne')}</Badge>
                                                : <Badge tone="bad">{t('testing.wrong')}</Badge>) : null}
                                </button>
                                {open === i && (
                                    <div className="mt-2 space-y-2">
                                        {c.check?.parsed && <p className="text-xs text-gray-500">{t('testing.parsed')}: <code>{c.check.parsed}</code>{c.check.detail ? ` — ${c.check.detail}` : ''}</p>}
                                        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2 text-xs text-gray-800 dark:bg-gray-900 dark:text-gray-200">{c.text ?? c.message ?? ''}</pre>
                                        {c.ok && (
                                            <div className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300">
                                                {t('testing.rate')}
                                                {[1, 2, 3, 4, 5].map((n) => (
                                                    <Btn key={n} small variant={c.rating === n ? 'primary' : 'ghost'} aria-label={t('testing.rateN', { n })}
                                                         onClick={() => aiPlayground.rate(run.id, i, n).then(() =>
                                                             setRun({ ...run, cells: run.cells.map((x, j) => j === i ? { ...x, rating: n } : x) })).catch(() => {})}>
                                                        {n}
                                                    </Btn>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                </Section>
            )}
        </div>
    );
}
