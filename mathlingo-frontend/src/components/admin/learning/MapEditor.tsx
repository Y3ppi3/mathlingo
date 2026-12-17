// src/components/admin/learning/MapEditor.tsx
//
// Редактор учебной карты: упорядоченный список этапов (игра + что нужно
// пройти раньше). Проверка идёт на лету тем же кодом, что на сервере
// (/maps/validate); опубликовать карту с ошибками нельзя. Публикация создаёт
// новую версию — уже выданные назначения остаются на своей версии, это
// показано в окне подтверждения.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminHasRole } from '../../../utils/auth';
import {
    errorText, learningAdmin, type AdminGame, type Issue, type MapDetail, type StageDraft, type Validation,
} from '../../../api/learningAdminApi';
import type { LearnerLevel, LearningStage } from '../../../api/studentApi';
import { Badge, Btn, Empty, Field, LoadError, Loading, Modal, Notice, PageHeader, Section } from './ui';
import { inputCls, mapStatusTone, selectCls, useFormatDate } from './helpers';
import AssignmentDialog from './AssignmentDialog';

const LEVELS: LearnerLevel[] = ['school', 'student', 'advanced'];

/** Новый ключ этапа: s1, s2… — первый свободный. */
const nextKey = (stages: StageDraft[]) => {
    const used = new Set(stages.map((s) => s.key));
    let i = stages.length + 1;
    while (used.has(`s${i}`)) i += 1;
    return `s${i}`;
};

const issueText = (t: (k: string, o?: Record<string, unknown>) => string, issue: Issue) =>
    t(`validation.${issue.code}`, { defaultValue: issue.message, stage: issue.stage ?? '' });

const MapEditor = () => {
    const { t } = useTranslation('adminLearning');
    const tt = t as unknown as (k: string, o?: Record<string, unknown>) => string;
    const fmt = useFormatDate();
    const { mapId } = useParams<{ mapId: string }>();
    const navigate = useNavigate();
    const isNew = mapId === 'new';
    const canManage = adminHasRole('superadmin', 'content_manager');
    const canAssign = adminHasRole('superadmin', 'teacher');

    const [detail, setDetail] = useState<MapDetail | null>(null);
    const [games, setGames] = useState<AdminGame[]>([]);
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [level, setLevel] = useState<LearnerLevel | ''>('');
    const [stages, setStages] = useState<StageDraft[]>([]);
    const [validation, setValidation] = useState<Validation | null>(null);
    const [dirty, setDirty] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [flash, setFlash] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirmPublish, setConfirmPublish] = useState(false);
    const [confirmArchive, setConfirmArchive] = useState(false);
    const [preview, setPreview] = useState<LearningStage[] | null>(null);
    const [assigning, setAssigning] = useState(false);
    const [adding, setAdding] = useState('');

    const apply = (d: MapDetail) => {
        setDetail(d);
        setTitle(d.title);
        setDescription(d.description ?? '');
        setLevel(d.level ?? '');
        setStages(d.stages ?? []);
        setValidation(d.validation);
        setDirty(false);
    };

    const load = useCallback(() => {
        setLoadError(null);
        learningAdmin.games().then(setGames).catch(() => undefined);
        if (isNew) return;
        learningAdmin.map(Number(mapId)).then(apply).catch((e) => setLoadError(errorText(e, t('maps.loadFailed'))));
    }, [isNew, mapId, t]);
    useEffect(load, [load]);

    // Проверка на лету (с задержкой, чтобы не дёргать сервер на каждую букву).
    const seq = useRef(0);
    useEffect(() => {
        if (!dirty) return;
        const my = ++seq.current;
        const timer = setTimeout(() => {
            learningAdmin.validateMap(stages, level || null)
                .then((v) => { if (my === seq.current) setValidation(v); })
                .catch(() => undefined);
        }, 350);
        return () => clearTimeout(timer);
    }, [stages, level, dirty]);

    const gameById = useMemo(() => Object.fromEntries(games.map((g) => [g.id, g])), [games]);
    const issuesByStage = useMemo(() => {
        const out: Record<string, Issue[]> = {};
        for (const i of validation?.errors ?? []) if (i.stage) (out[i.stage] ??= []).push(i);
        return out;
    }, [validation]);
    const mapIssues = (validation?.errors ?? []).filter((i) => !i.stage);
    const editable = canManage && detail?.status !== 'archived';

    const change = (fn: (prev: StageDraft[]) => StageDraft[]) => { setStages(fn); setDirty(true); };
    const update = (i: number, patch: Partial<StageDraft>) => change((prev) => prev.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    const move = (i: number, d: -1 | 1) => change((prev) => {
        const next = [...prev];
        const [item] = next.splice(i, 1);
        next.splice(i + d, 0, item);
        return next;
    });
    const remove = (i: number) => change((prev) => {
        const key = prev[i].key;
        // Удаляя этап, снимаем и ссылки на него — иначе карта сразу станет ошибочной.
        return prev.filter((_, j) => j !== i).map((s) => ({ ...s, requires: s.requires.filter((r) => r !== key) }));
    });
    const addStage = (gameId: string) => {
        if (!gameId) return;
        const g = gameById[gameId];
        change((prev) => {
            const last = prev[prev.length - 1];
            return [...prev, { key: nextKey(prev), title: g?.title ?? gameId, content: { type: 'game', id: gameId }, requires: last ? [last.key] : [] }];
        });
        setAdding('');
    };

    const save = async (): Promise<MapDetail | null> => {
        if (!title.trim()) { setError(t('maps.titleRequired')); return null; }
        setBusy(true);
        setError(null);
        try {
            const payload = { title: title.trim(), description: description.trim() || null, level: level || null, stages };
            const d = isNew ? await learningAdmin.createMap(payload) : await learningAdmin.updateMap(Number(mapId), payload);
            apply(d);
            setFlash(t('maps.saved'));
            if (isNew) navigate(`/admin/maps/${d.id}`, { replace: true });
            return d;
        } catch (e) {
            setError(errorText(e, t('common.saveFailed')));
            return null;
        } finally {
            setBusy(false);
        }
    };

    const act = async (fn: () => Promise<MapDetail>, message: string) => {
        setBusy(true);
        setError(null);
        try {
            apply(await fn());
            setFlash(message);
        } catch (e) {
            const v = (e as { response?: { data?: { detail?: { validation?: Validation } } } })?.response?.data?.detail?.validation;
            if (v) setValidation(v);
            setError(errorText(e, t('common.saveFailed')));
        } finally {
            setBusy(false);
        }
    };

    const publish = async () => {
        setConfirmPublish(false);
        const d = dirty ? await save() : detail;
        if (!d) return;
        await act(() => learningAdmin.publishMap(d.id), t('maps.published', { version: d.published_version + 1 }));
    };

    const toggleDefault = async () => {
        if (!detail) return;
        setBusy(true);
        try {
            await learningAdmin.setDefaultMap(detail.id, !detail.is_default);
            apply(await learningAdmin.map(detail.id));
            setFlash(t(detail.is_default ? 'maps.defaultOff' : 'maps.defaultOn'));
        } catch (e) {
            setError(errorText(e, t('common.saveFailed')));
        } finally {
            setBusy(false);
        }
    };

    const openPreview = async () => {
        if (!detail) return;
        if (dirty && !(await save())) return;
        try {
            setPreview((await learningAdmin.previewMap(detail.id, true)).stages);
        } catch (e) {
            setError(errorText(e, t('common.loadFailed')));
        }
    };

    if (loadError) return <div className="p-6"><LoadError message={loadError} onRetry={load} /></div>;
    if (!isNew && !detail) return <div className="p-6"><Loading /></div>;

    const errorsCount = validation?.errors.length ?? 0;
    const status = detail?.status ?? 'draft';

    return (
        <div className="space-y-6 p-4 sm:p-6">
            <div className="text-sm"><Link to="/admin/maps" className="text-gray-500 hover:underline">← {t('maps.title')}</Link></div>
            <PageHeader
                title={isNew ? t('maps.new') : detail!.title}
                subtitle={!isNew && (
                    <span className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={mapStatusTone(detail!)}>{t(`maps.status.${status}`)}</Badge>
                        {detail!.published_version > 0 && <span>{t('maps.liveVersion', { version: detail!.published_version })}</span>}
                        {detail!.is_default && <Badge tone="info">{t('maps.default')}</Badge>}
                        {detail!.has_unpublished_changes && detail!.published_version > 0 && <Badge tone="warn">{t('maps.unpublishedChanges')}</Badge>}
                    </span>
                )}
                actions={<>
                    {editable && <Btn disabled={busy || !dirty && !isNew} onClick={save}>{t('maps.saveDraft')}</Btn>}
                    {!isNew && <Btn disabled={busy} onClick={openPreview}>{t('maps.previewAsStudent')}</Btn>}
                    {editable && !isNew && <Btn variant="primary" disabled={busy || errorsCount > 0 || stages.length === 0} onClick={() => setConfirmPublish(true)}
                                                title={errorsCount ? t('maps.fixErrorsFirst') : undefined}>{t('maps.publish')}</Btn>}
                </>}
            />

            {flash && <Notice tone="good" title={flash} action={<Btn small variant="ghost" onClick={() => setFlash(null)}>{t('common.close')}</Btn>} />}
            {error && <Notice tone="bad" title={error} />}
            {dirty && <Notice tone="warn" title={t('maps.unsaved')} />}
            {detail && detail.live_problems.length > 0 && (
                <Notice tone="bad" title={t('maps.liveProblemsTitle')}>
                    <ul className="list-disc pl-5">{detail.live_problems.map((p, i) => <li key={i}>{issueText(tt, p)}</li>)}</ul>
                </Notice>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                    <Field label={t('maps.titleField')}>
                        {(id) => <input id={id} className={inputCls} maxLength={160} disabled={!editable} value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} />}
                    </Field>
                </div>
                <Field label={t('common.level')} hint={t('maps.levelHint')}>
                    {(id) => (
                        <select id={id} className={selectCls} disabled={!editable} value={level} onChange={(e) => { setLevel(e.target.value as LearnerLevel | ''); setDirty(true); }}>
                            <option value="">{t('level.any')}</option>
                            {LEVELS.map((l) => <option key={l} value={l}>{t(`level.${l}`)}</option>)}
                        </select>
                    )}
                </Field>
                <div className="sm:col-span-3">
                    <Field label={t('maps.description')}>
                        {(id) => <textarea id={id} className={inputCls} rows={2} maxLength={1000} disabled={!editable} value={description} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} />}
                    </Field>
                </div>
            </div>

            <Section title={t('maps.stages', { count: stages.length })}
                     actions={validation && (errorsCount
                         ? <Badge tone="bad">{t('maps.errors', { count: errorsCount })}</Badge>
                         : stages.length > 0 && <Badge tone="good">{t('maps.valid')}</Badge>)}>
                {mapIssues.length > 0 && (
                    <Notice tone="bad"><ul className="list-disc pl-5">{mapIssues.map((p, i) => <li key={i}>{issueText(tt, p)}</li>)}</ul></Notice>
                )}
                {(validation?.warnings ?? []).map((w, i) => <Notice key={i} tone="warn" title={issueText(tt, w)} />)}
                {stages.length === 0 ? <Empty title={t('maps.noStages')} hint={t('maps.noStagesHint')} /> : (
                    <ol className="space-y-2">
                        {stages.map((s, i) => {
                            const g = gameById[s.content.id];
                            const issues = issuesByStage[s.key] ?? [];
                            const earlier = stages.slice(0, i);
                            return (
                                <li key={i} data-stage-key={s.key}
                                    className={`rounded-xl border p-3 ${issues.length ? 'border-rose-300 dark:border-rose-500/50' : 'border-gray-200 dark:border-gray-700'}`}>
                                    <div className="flex flex-col gap-2 lg:flex-row lg:items-start">
                                        <span className="w-7 flex-shrink-0 pt-2 text-sm font-bold text-gray-400">{i + 1}.</span>
                                        <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-3">
                                            <input aria-label={t('maps.stageTitle')} className={inputCls} disabled={!editable} value={s.title} maxLength={160}
                                                   onChange={(e) => update(i, { title: e.target.value })} />
                                            <select aria-label={t('maps.stageGame')} className={selectCls} disabled={!editable} value={s.content.id}
                                                    onChange={(e) => update(i, { content: { type: 'game', id: e.target.value } })}>
                                                {!g && <option value={s.content.id}>{s.content.id} — {t('maps.unknownGame')}</option>}
                                                {games.map((x) => <option key={x.id} value={x.id}>{x.icon} {x.title}{x.status === 'archived' ? ` (${t('games.status.archived')})` : ''}</option>)}
                                            </select>
                                            <input aria-label={t('maps.stageKey')} title={t('maps.stageKeyHint')} className={`${inputCls} font-mono`} disabled={!editable} value={s.key} maxLength={64}
                                                   onChange={(e) => {
                                                       const nextKeyValue = e.target.value.replace(/[^A-Za-z0-9_-]/g, '');
                                                       const old = s.key;
                                                       change((prev) => prev.map((x, j) => j === i ? { ...x, key: nextKeyValue } : { ...x, requires: x.requires.map((r) => (r === old ? nextKeyValue : r)) }));
                                                   }} />
                                            <div className="sm:col-span-3">
                                                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">{t('maps.requires')}: </span>
                                                {earlier.length === 0 ? <span className="text-xs text-gray-500">{t('maps.firstStage')}</span> : (
                                                    <span className="inline-flex flex-wrap gap-1.5 align-middle">
                                                        {earlier.map((p) => {
                                                            const on = s.requires.includes(p.key);
                                                            return (
                                                                <label key={p.key} className={`cursor-pointer rounded-full border px-2 py-0.5 text-xs ${on ? 'border-brand bg-brand/10 text-brand dark:text-brand-light' : 'border-gray-300 text-gray-600 dark:border-gray-600 dark:text-gray-300'}`}>
                                                                    <input type="checkbox" className="sr-only" disabled={!editable} checked={on}
                                                                           onChange={() => update(i, { requires: on ? s.requires.filter((r) => r !== p.key) : [...s.requires, p.key] })} />
                                                                    {p.title || p.key}
                                                                </label>
                                                            );
                                                        })}
                                                    </span>
                                                )}
                                                {s.requires.filter((r) => !earlier.some((p) => p.key === r)).map((r) => <Badge key={r} tone="bad">{r}</Badge>)}
                                            </div>
                                        </div>
                                        {editable && (
                                            <div className="flex gap-1 lg:flex-col">
                                                <Btn small variant="ghost" aria-label={t('maps.moveUp')} disabled={i === 0} onClick={() => move(i, -1)}>↑</Btn>
                                                <Btn small variant="ghost" aria-label={t('maps.moveDown')} disabled={i === stages.length - 1} onClick={() => move(i, 1)}>↓</Btn>
                                                <Btn small variant="ghost" aria-label={t('maps.removeStage')} onClick={() => remove(i)}>✕</Btn>
                                            </div>
                                        )}
                                    </div>
                                    {issues.length > 0 && (
                                        <ul className="mt-2 list-disc pl-12 text-xs font-medium text-cardinal">{issues.map((p, k) => <li key={k}>{issueText(tt, p)}</li>)}</ul>
                                    )}
                                </li>
                            );
                        })}
                    </ol>
                )}
                {editable && (
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <select aria-label={t('maps.addStage')} className={selectCls} value={adding} onChange={(e) => addStage(e.target.value)}>
                            <option value="">{t('maps.addStage')}…</option>
                            {games.filter((g) => g.status === 'published').map((g) => <option key={g.id} value={g.id}>{g.icon} {g.title} · {g.category}</option>)}
                        </select>
                    </div>
                )}
            </Section>

            {detail && (
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <Section title={t('maps.assignmentsSection')}
                             actions={canAssign && status === 'published' && <Btn small onClick={() => setAssigning(true)}>{t('games.assign')}</Btn>}>
                        {detail.assignments.length === 0 ? <p className="text-sm text-gray-500">{t('maps.noAssignments')}</p> : (
                            <ul className="space-y-1 text-sm">
                                {detail.assignments.map((a) => (
                                    <li key={a.id}><Link className="underline" to={`/admin/assignments/${a.id}`}>{a.title}</Link> <span className="text-xs text-gray-500">v{a.map_version}</span></li>
                                ))}
                            </ul>
                        )}
                    </Section>
                    <Section title={t('maps.versions')}>
                        {detail.versions.length === 0 ? <p className="text-sm text-gray-500">{t('maps.neverPublished')}</p> : (
                            <ul className="space-y-1 text-sm">
                                {detail.versions.map((v) => <li key={v.version}>v{v.version} · {fmt(v.published_at, true)} · {t('maps.stageCount', { count: v.stage_count })}</li>)}
                            </ul>
                        )}
                    </Section>
                </div>
            )}

            {detail && canManage && (
                <div className="flex flex-wrap gap-2 border-t border-gray-200 pt-4 dark:border-gray-700">
                    {status === 'published' && <Btn disabled={busy} onClick={toggleDefault}>{detail.is_default ? t('maps.unsetDefault') : t('maps.setDefault')}</Btn>}
                    {status !== 'archived'
                        ? <Btn variant="danger" disabled={busy} onClick={() => setConfirmArchive(true)}>{t('maps.archive')}</Btn>
                        : <Btn disabled={busy} onClick={() => act(() => learningAdmin.restoreMap(detail.id), t('maps.restored'))}>{t('maps.restore')}</Btn>}
                </div>
            )}

            {confirmPublish && detail && (
                <Modal title={t('maps.publishTitle', { version: detail.published_version + 1 })} onClose={() => setConfirmPublish(false)}
                       footer={<><Btn onClick={() => setConfirmPublish(false)}>{t('common.cancel')}</Btn><Btn variant="primary" onClick={publish}>{t('maps.publish')}</Btn></>}>
                    <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700 dark:text-gray-300">
                        <li>{t('maps.impactStages', { count: stages.length })}</li>
                        {detail.is_default && <li>{t('maps.impactDefault')}</li>}
                        <li>{detail.assignments.length ? t('maps.impactAssignments', { count: detail.assignments.length, started: detail.students_started }) : t('maps.impactNoAssignments')}</li>
                        <li>{t('maps.impactProgress')}</li>
                    </ul>
                </Modal>
            )}
            {confirmArchive && detail && (
                <Modal title={t('maps.archiveTitle')} onClose={() => setConfirmArchive(false)}
                       footer={<><Btn onClick={() => setConfirmArchive(false)}>{t('common.cancel')}</Btn>
                           <Btn variant="danger" onClick={() => { setConfirmArchive(false); act(() => learningAdmin.archiveMap(detail.id), t('maps.archived')); }}>{t('maps.archive')}</Btn></>}>
                    <p className="text-sm text-gray-700 dark:text-gray-300">{t('maps.archiveExplain')}</p>
                    {detail.assignments.length > 0 && <Notice tone="warn" title={t('maps.archiveImpact', { count: detail.assignments.length })} />}
                    {detail.is_default && <Notice tone="warn" title={t('maps.archiveDefault')} />}
                </Modal>
            )}
            {preview && (
                <Modal title={t('maps.previewTitle')} onClose={() => setPreview(null)} wide>
                    <p className="text-sm text-gray-600 dark:text-gray-400">{t('maps.previewExplain')}</p>
                    <ol className="space-y-1.5">
                        {preview.map((s) => (
                            <li key={s.key} className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm dark:border-gray-700">
                                <span>{s.game?.icon} {s.title}</span>
                                <span className="flex items-center gap-2">
                                    <Badge tone={s.status === 'available' ? 'good' : s.status === 'unavailable' ? 'bad' : 'neutral'}>{t(`stageStatus.${s.status}`)}</Badge>
                                    {s.game && <a className="text-xs underline" href={`/admin/preview/games/${encodeURIComponent(s.game.id)}`} target="_blank" rel="noreferrer">{t('games.preview')}</a>}
                                </span>
                            </li>
                        ))}
                    </ol>
                </Modal>
            )}
            {assigning && detail && (
                <AssignmentDialog initial={{ content_type: 'map', content_id: String(detail.id) }} onClose={() => setAssigning(false)}
                                  onCreated={() => { setAssigning(false); setFlash(t('assignments.created')); load(); }} />
            )}
        </div>
    );
};

export default MapEditor;
