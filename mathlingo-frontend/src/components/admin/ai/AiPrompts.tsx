// src/components/admin/ai/AiPrompts.tsx
//
// Реестр системных промптов: версии, черновик, предпросмотр (без обращения к
// модели), сравнение, публикация и откат. Правила безопасности добавляет
// сервер — они показаны, но не редактируются.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { aiPrompts, type PromptDetail } from '../../../api/aiAdminApi';
import { errorText } from '../../../api/learningAdminApi';
import { getAdminRole } from '../../../utils/auth';
import { Badge, Btn, Field, LoadError, Loading, Notice, PageHeader, Section, Table, Td } from '../learning/ui';
import { inputCls, useFormatDate } from '../learning/helpers';
import { useLoad } from './useLoad';

export default function AiPrompts() {
    const { t } = useTranslation('adminAi');
    const { data, error, loading, reload } = useLoad(() => aiPrompts.list());
    const [key, setKey] = useState<string | null>(null);
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    if (key) return <PromptEditor promptKey={key} onBack={() => { setKey(null); reload(); }} />;
    return (
        <div className="space-y-4">
            <PageHeader title={t('prompts.title')} subtitle={t('prompts.subtitle')} />
            <Table label={t('prompts.title')} head={[t('prompts.key'), t('prompts.purpose'), t('prompts.active'), t('prompts.drafts'), '']}>
                {data.map((p) => (
                    <tr key={p.key}>
                        <Td><code className="text-xs">{p.key}</code><div className="text-xs text-gray-500 dark:text-gray-400">{p.description}</div></Td>
                        <Td>{t(`purposes.${p.purpose}`, { defaultValue: p.purpose })}</Td>
                        <Td>{p.uses_builtin ? <Badge>{t('prompts.builtin')}</Badge> : <Badge tone="good">v{p.published_version}</Badge>}</Td>
                        <Td>{p.drafts}</Td>
                        <Td><Btn small onClick={() => setKey(p.key)}>{t('common.open')}</Btn></Td>
                    </tr>
                ))}
            </Table>
        </div>
    );
}

function PromptEditor({ promptKey, onBack }: { promptKey: string; onBack: () => void }) {
    const { t } = useTranslation('adminAi');
    const fmt = useFormatDate();
    const canPublish = getAdminRole() === 'superadmin';
    const { data, error, loading, reload } = useLoad(() => aiPrompts.get(promptKey), [promptKey]);
    const [text, setText] = useState<string | null>(null);
    const [note, setNote] = useState('');
    const [values, setValues] = useState<Record<string, string>>({});
    const [preview, setPreview] = useState<{ errors: string[]; rendered: string; missing_values: string[] } | null>(null);
    const [diff, setDiff] = useState<string[] | null>(null);
    const [msg, setMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;
    const d: PromptDetail = data;
    const content = text ?? d.active_text;
    const act = async (fn: () => Promise<unknown>, ok: string) => {
        setMsg(null);
        try {
            await fn();
            setMsg({ tone: 'good', text: ok });
            reload();
        } catch (e) {
            setMsg({ tone: 'bad', text: errorText(e, t('common.actionFailed')) });
        }
    };
    return (
        <div className="space-y-5">
            <PageHeader title={promptKey} subtitle={d.description} actions={<Btn onClick={onBack}>{t('common.back')}</Btn>} />
            {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
            <Section title={t('prompts.guardrails')}>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t('prompts.guardrailsHint')}</p>
                <pre className="whitespace-pre-wrap rounded bg-gray-50 p-2 text-xs text-gray-700 dark:bg-gray-900 dark:text-gray-300">{d.guardrails}</pre>
            </Section>
            <Section title={t('prompts.edit')}>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t('prompts.varsHint', { vars: d.allowed_vars.map((v) => `$${v}`).join(', ') })}</p>
                <Field label={t('prompts.text')}>
                    {(id) => <textarea id={id} rows={8} maxLength={8000} className={`${inputCls} font-mono`} value={content} onChange={(e) => setText(e.target.value)} />}
                </Field>
                <Field label={t('prompts.note')}>
                    {(id) => <input id={id} maxLength={300} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />}
                </Field>
                <div className="grid gap-2 sm:grid-cols-3">
                    {d.allowed_vars.map((v) => (
                        <Field key={v} label={`$${v}`}>
                            {(id) => <input id={id} className={inputCls} value={values[v] ?? ''} onChange={(e) => setValues({ ...values, [v]: e.target.value })} />}
                        </Field>
                    ))}
                </div>
                <div className="flex flex-wrap gap-2">
                    <Btn onClick={() => aiPrompts.preview(promptKey, content, values).then(setPreview).catch((e) => setMsg({ tone: 'bad', text: errorText(e, t('common.actionFailed')) }))}>
                        {t('prompts.preview')}
                    </Btn>
                    <Btn variant="primary" onClick={() => void act(() => aiPrompts.createDraft(promptKey, content, note || undefined), t('prompts.draftSaved'))}>
                        {t('prompts.saveDraft')}
                    </Btn>
                </div>
                {preview && (
                    <div className="space-y-2">
                        {preview.errors.length > 0 && <Notice tone="bad">{preview.errors.join('; ')}</Notice>}
                        {preview.missing_values.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{t('prompts.missing', { vars: preview.missing_values.join(', ') })}</p>}
                        <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2 text-xs text-gray-800 dark:bg-gray-900 dark:text-gray-200">{preview.rendered}</pre>
                    </div>
                )}
            </Section>
            <Section title={t('prompts.versions')}>
                <Table label={t('prompts.versions')} head={['v', t('routing.status'), t('prompts.note'), t('prompts.created'), '']}>
                    <tr>
                        <Td>0</Td><Td>{d.active_version === null ? <Badge tone="good">{t('prompts.activeNow')}</Badge> : <Badge>{t('prompts.builtin')}</Badge>}</Td>
                        <Td className="text-xs">{t('prompts.builtinNote')}</Td><Td>—</Td>
                        <Td>{canPublish && d.active_version !== null && <Btn small onClick={() => void act(() => aiPrompts.rollback(promptKey, 0), t('prompts.rolledBack'))}>{t('prompts.useThis')}</Btn>}</Td>
                    </tr>
                    {d.versions.map((v) => (
                        <tr key={v.version}>
                            <Td>{v.version}</Td>
                            <Td><Badge tone={v.status === 'published' ? 'good' : v.status === 'draft' ? 'info' : 'neutral'}>{t(`prompts.status.${v.status}`)}</Badge></Td>
                            <Td className="text-xs">{v.note ?? ''}</Td>
                            <Td className="text-xs">{fmt(v.created_at)}</Td>
                            <Td>
                                <div className="flex justify-end gap-1.5">
                                    <Btn small variant="ghost" onClick={() => aiPrompts.diff(promptKey, d.active_version ?? 0, v.version).then((r) => setDiff(r.diff)).catch(() => {})}>{t('prompts.diff')}</Btn>
                                    <Btn small variant="ghost" onClick={() => setText(v.content)}>{t('prompts.load')}</Btn>
                                    {canPublish && v.status !== 'published' && (
                                        <Btn small onClick={() => void act(() => (v.status === 'draft' ? aiPrompts.publish(promptKey, v.version) : aiPrompts.rollback(promptKey, v.version)),
                                            t('prompts.published'))}>{v.status === 'draft' ? t('prompts.publish') : t('prompts.useThis')}</Btn>
                                    )}
                                </div>
                            </Td>
                        </tr>
                    ))}
                </Table>
                {diff && (
                    <pre className="max-h-72 overflow-auto rounded bg-gray-50 p-2 text-xs dark:bg-gray-900" aria-label={t('prompts.diff')}>
                        {diff.length === 0 ? t('prompts.noDiff') : diff.map((line, i) => (
                            <div key={i} className={line.startsWith('+') ? 'text-green-700 dark:text-green-400' : line.startsWith('-') ? 'text-red-700 dark:text-red-400' : 'text-gray-600 dark:text-gray-400'}>{line}</div>
                        ))}
                    </pre>
                )}
            </Section>
        </div>
    );
}
