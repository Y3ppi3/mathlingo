// Темы каталога для учебных планов: чего не хватает, предпосылки, критерий и
// публикация (docs/CATALOG.md).
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { catalogAdmin, type CatalogEntry, type CatalogItem, type CatalogProblem } from '../../api/catalogAdminApi';
import { Badge, Btn, Field, LoadError, Loading, Modal, Notice, PageHeader, Table, Td } from './learning/ui';
import { inputCls } from './learning/helpers';

interface Failure { code?: string; problems?: CatalogProblem[]; names?: string[] }
const failureOf = (err: unknown): Failure =>
    (err as { response?: { data?: { detail?: Failure } } })?.response?.data?.detail ?? {};

function EntryDialog({ item, all, onClose, onSaved }: {
    item: CatalogItem; all: CatalogItem[]; onClose: () => void; onSaved: () => void;
}) {
    const { t } = useTranslation('adminLearning');
    const [entry, setEntry] = useState<CatalogEntry>({
        practice_group_id: item.practice_group_id, recheck_group_id: item.recheck_group_id,
        min_correct: item.min_correct, durations_confirmed: item.durations_confirmed, requires: item.requires,
    });
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const save = async () => {
        setBusy(true);
        setError('');
        try {
            await catalogAdmin.save(item.skill_id, entry);
            onSaved();
        } catch (err) {
            const { code, problems } = failureOf(err);
            setError(code === 'prerequisite_cycle' ? t('topics.problem.prerequisite_cycle')
                : code === 'published_incomplete'
                    ? `${t('topics.publishedIncomplete')} ${(problems ?? []).map((p) => t(`topics.problem.${p}`)).join('; ')}`
                    : t('common.saveFailed'));
        } finally {
            setBusy(false);
        }
    };

    const groupSelect = (key: 'practice_group_id' | 'recheck_group_id', label: string) => (
        <Field label={label}>
            {(id) => (
                <select id={id} className={inputCls} value={entry[key] ?? ''}
                    onChange={(e) => setEntry({ ...entry, [key]: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">{t('topics.noGroup')}</option>
                    {item.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
            )}
        </Field>
    );

    return (
        <Modal title={item.name} onClose={onClose} wide
            footer={<Btn variant="primary" disabled={busy} onClick={() => void save()}>{t('common.save')}</Btn>}>
            <div className="space-y-4">
                {error && <Notice tone="bad" title={error} />}
                {item.groups.length === 0 && <Notice tone="warn" title={t('topics.noTaskGroups')} />}
                {groupSelect('practice_group_id', t('topics.practice'))}
                {groupSelect('recheck_group_id', t('topics.recheck'))}
                <Field label={t('topics.minCorrect')} hint={t('topics.minCorrectHint')}>
                    {(id) => (
                        <input id={id} type="number" min={1} max={100} className={inputCls} value={entry.min_correct ?? ''}
                            onChange={(e) => setEntry({ ...entry, min_correct: e.target.value ? Number(e.target.value) : null })} />
                    )}
                </Field>
                <fieldset>
                    <legend className="text-sm font-semibold">{t('topics.requires')}</legend>
                    <div className="mt-1 max-h-48 space-y-1 overflow-y-auto rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                        {all.filter((o) => o.skill_id !== item.skill_id).map((o) => (
                            <label key={o.skill_id} className="flex items-start gap-2 text-sm">
                                <input type="checkbox" className="mt-1" checked={entry.requires.includes(o.skill_id)}
                                    onChange={(e) => setEntry({
                                        ...entry,
                                        requires: e.target.checked ? [...entry.requires, o.skill_id]
                                            : entry.requires.filter((r) => r !== o.skill_id),
                                    })} />
                                <span className="break-words">{o.subject_name} — {o.name}</span>
                            </label>
                        ))}
                    </div>
                </fieldset>
                <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1" name="durations" checked={entry.durations_confirmed}
                        onChange={(e) => setEntry({ ...entry, durations_confirmed: e.target.checked })} />
                    <span>{t('topics.durations')}</span>
                </label>
            </div>
        </Modal>
    );
}

export default function TopicsPanel() {
    const { t } = useTranslation('adminLearning');
    const [items, setItems] = useState<CatalogItem[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [error, setError] = useState('');
    const [editing, setEditing] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setFailed(false);
        try {
            setItems(await catalogAdmin.list());
        } catch {
            setFailed(true);
        }
    }, []);
    useEffect(() => { void load(); }, [load]);

    const act = async (action: () => Promise<unknown>) => {
        setBusy(true);
        setError('');
        try {
            await action();
            await load();
        } catch (err) {
            const { code, problems, names } = failureOf(err);
            setError(code === 'has_dependants' ? t('topics.hasDependants', { names: (names ?? []).join(', ') })
                : code === 'incomplete' ? (problems ?? []).map((p) => t(`topics.problem.${p}`)).join('; ')
                    : t('common.saveFailed'));
        } finally {
            setBusy(false);
        }
    };

    if (failed) return <div className="p-4 sm:p-6"><LoadError message={t('topics.loadError')} onRetry={() => void load()} /></div>;
    if (!items) return <div className="p-6"><Loading /></div>;
    const nameOf = new Map(items.map((i) => [i.skill_id, i.name]));
    const current = items.find((i) => i.skill_id === editing);

    return (
        <div className="space-y-5 p-4 sm:p-6">
            <PageHeader title={t('topics.title')}
                subtitle={t('topics.summary', { available: items.filter((i) => i.available).length, total: items.length })} />
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('topics.subtitle')}</p>
            {error && <Notice tone="bad" title={error} />}
            <Table label={t('topics.title')} head={[t('topics.topic'), t('topics.state'), t('topics.missing'), t('topics.actions')]}>
                {items.map((item) => (
                    <tr key={item.skill_id} data-topic={item.name}>
                        <Td>
                            <span className="font-semibold">{item.name}</span>
                            <span className="block text-xs text-gray-500">{item.subject_name}</span>
                            {item.requires.length > 0 && (
                                <span className="block text-xs text-gray-500">
                                    {t('topics.after', { names: item.requires.map((r) => nameOf.get(r)).join(', ') })}
                                </span>
                            )}
                        </Td>
                        <Td>
                            {item.available ? <Badge tone="good">{t('topics.available')}</Badge>
                                : item.published ? <Badge tone="bad">{t('topics.broken')}</Badge>
                                    : <Badge>{t('topics.draft')}</Badge>}
                        </Td>
                        <Td>
                            {item.problems.length === 0 ? '—' : (
                                <ul className="list-disc space-y-0.5 pl-4 text-xs">
                                    {item.problems.map((p) => <li key={p}>{t(`topics.problem.${p}`)}</li>)}
                                </ul>
                            )}
                        </Td>
                        <Td>
                            <div className="flex flex-wrap gap-2">
                                <Btn small onClick={() => { setError(''); setEditing(item.skill_id); }}>{t('topics.edit')}</Btn>
                                {item.published
                                    ? <Btn small variant="danger" disabled={busy} onClick={() => void act(() => catalogAdmin.unpublish(item.skill_id))}>{t('topics.unpublish')}</Btn>
                                    : <Btn small variant="primary" disabled={busy || item.problems.length > 0} onClick={() => void act(() => catalogAdmin.publish(item.skill_id))}>{t('topics.publish')}</Btn>}
                            </div>
                        </Td>
                    </tr>
                ))}
            </Table>
            {current && (
                <EntryDialog item={current} all={items} onClose={() => setEditing(null)}
                    onSaved={() => { setEditing(null); void load(); }} />
            )}
        </div>
    );
}
