// src/components/admin/learning/GamesRegistryPanel.tsx
//
// «Игры и упражнения»: единый реестр (каталог + статус + источник заданий +
// где используется). Отсюда — предпросмотр без записи прогресса, назначение,
// снятие с публикации с предупреждением о последствиях.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminHasRole } from '../../../utils/auth';
import { errorText, learningAdmin, type AdminGame } from '../../../api/learningAdminApi';
import { Badge, Btn, Empty, Field, LoadError, Loading, Modal, Notice, PageHeader, Table, Td } from './ui';
import { inputCls, selectCls } from './helpers';
import AssignmentDialog from './AssignmentDialog';

const LEVELS = ['school', 'student', 'advanced'] as const;

const GamesRegistryPanel = () => {
    const { t } = useTranslation('adminLearning');
    const canManage = adminHasRole('superadmin', 'content_manager');
    const canAssign = adminHasRole('superadmin', 'teacher');
    const [games, setGames] = useState<AdminGame[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [q, setQ] = useState('');
    const [category, setCategory] = useState('');
    const [level, setLevel] = useState('');
    const [status, setStatus] = useState('');
    const [openId, setOpenId] = useState<string | null>(null);
    const [archiving, setArchiving] = useState<AdminGame | null>(null);
    const [note, setNote] = useState('');
    const [assigning, setAssigning] = useState<AdminGame | null>(null);
    const [busy, setBusy] = useState(false);
    const [flash, setFlash] = useState<string | null>(null);

    const load = useCallback(() => {
        setError(null);
        learningAdmin.games().then(setGames).catch((e) => setError(errorText(e, t('games.loadFailed'))));
    }, [t]);
    useEffect(load, [load]);

    const categories = useMemo(() => [...new Set((games ?? []).map((g) => g.category))], [games]);
    const visible = useMemo(() => (games ?? []).filter((g) => {
        const needle = q.trim().toLowerCase();
        if (needle && !`${g.title} ${g.id} ${g.description}`.toLowerCase().includes(needle)) return false;
        if (category && g.category !== category) return false;
        if (level && !g.levels.includes(level as typeof LEVELS[number])) return false;
        if (status && g.status !== status) return false;
        return true;
    }), [games, q, category, level, status]);

    const setGameStatus = async (game: AdminGame, next: 'published' | 'archived', withNote?: string | null) => {
        setBusy(true);
        try {
            await learningAdmin.setGameStatus(game.id, next, withNote);
            setFlash(t(next === 'archived' ? 'games.archived' : 'games.restored', { title: game.title }));
            setArchiving(null);
            load();
        } catch (e) {
            setError(errorText(e, t('common.saveFailed')));
        } finally {
            setBusy(false);
        }
    };

    if (error && !games) return <div className="p-6"><LoadError message={error} onRetry={load} /></div>;
    if (!games) return <div className="p-6"><Loading /></div>;

    return (
        <div className="space-y-5 p-4 sm:p-6">
            <PageHeader title={t('games.title')} subtitle={t('games.subtitle', { count: games.length })}
                        actions={<Link to="/admin/game-scenarios"><Btn>{t('games.scenarios')}</Btn></Link>} />
            {flash && <Notice tone="good" title={flash} action={<Btn small variant="ghost" onClick={() => setFlash(null)}>{t('common.close')}</Btn>} />}
            {error && <Notice tone="bad" title={error} />}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <input aria-label={t('common.search')} placeholder={t('games.searchPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)} className={inputCls} />
                <select aria-label={t('games.category')} value={category} onChange={(e) => setCategory(e.target.value)} className={selectCls}>
                    <option value="">{t('games.allCategories')}</option>
                    {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select aria-label={t('common.level')} value={level} onChange={(e) => setLevel(e.target.value)} className={selectCls}>
                    <option value="">{t('common.allLevels')}</option>
                    {LEVELS.map((l) => <option key={l} value={l}>{t(`level.${l}`)}</option>)}
                </select>
                <select aria-label={t('common.status')} value={status} onChange={(e) => setStatus(e.target.value)} className={selectCls}>
                    <option value="">{t('common.allStatuses')}</option>
                    <option value="published">{t('games.status.published')}</option>
                    <option value="archived">{t('games.status.archived')}</option>
                </select>
            </div>

            {visible.length === 0 ? <Empty title={t('games.noMatch')} /> : (
                <Table label={t('games.title')} head={[t('games.col.game'), t('games.category'), t('common.level'), t('games.col.content'), t('games.col.usage'), t('common.status'), '']}>
                    {visible.map((g) => (
                        <FragmentRow key={g.id} game={g} open={openId === g.id} onToggle={() => setOpenId(openId === g.id ? null : g.id)}
                                     canManage={canManage} canAssign={canAssign}
                                     onArchive={() => { setNote(''); setArchiving(g); }}
                                     onRestore={() => setGameStatus(g, 'published')}
                                     onAssign={() => setAssigning(g)} busy={busy} />
                    ))}
                </Table>
            )}

            {archiving && (
                <Modal title={t('games.archiveTitle', { title: archiving.title })} onClose={() => setArchiving(null)}
                       footer={<>
                           <Btn onClick={() => setArchiving(null)}>{t('common.cancel')}</Btn>
                           <Btn variant="danger" disabled={busy} onClick={() => setGameStatus(archiving, 'archived', note || null)}>{t('games.archive')}</Btn>
                       </>}>
                    <p className="text-sm text-gray-700 dark:text-gray-300">{t('games.archiveExplain')}</p>
                    {(archiving.maps.length > 0 || archiving.active_assignments > 0) ? (
                        <Notice tone="warn" title={t('games.archiveImpact')}>
                            <ul className="mt-1 list-disc pl-5">
                                {archiving.maps.map((m) => <li key={m.id}>{t('games.inMap', { title: m.title })}</li>)}
                                {archiving.active_assignments > 0 && <li>{t('games.inAssignments', { count: archiving.active_assignments })}</li>}
                            </ul>
                        </Notice>
                    ) : <Notice tone="neutral" title={t('games.archiveNoImpact')} />}
                    <Field label={t('games.note')} hint={t('games.noteHint')}>
                        {(id) => <input id={id} className={inputCls} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
                    </Field>
                </Modal>
            )}
            {assigning && (
                <AssignmentDialog initial={{ content_type: 'game', content_id: assigning.id }} onClose={() => setAssigning(null)}
                                  onCreated={() => { setAssigning(null); setFlash(t('assignments.created')); load(); }} />
            )}
        </div>
    );
};

function FragmentRow({ game: g, open, onToggle, canManage, canAssign, onArchive, onRestore, onAssign, busy }: {
    game: AdminGame; open: boolean; onToggle: () => void; canManage: boolean; canAssign: boolean;
    onArchive: () => void; onRestore: () => void; onAssign: () => void; busy: boolean;
}) {
    const { t } = useTranslation('adminLearning');
    const archived = g.status === 'archived';
    const source = g.scenario
        ? <Badge tone={g.scenario.kind === 'withdrawn' ? 'bad' : g.scenario.kind === 'custom' ? 'info' : 'neutral'}>
            {t(`games.source.${g.scenario.kind}`, { count: g.scenario.tasks })}
          </Badge>
        : <Badge>{t('games.source.levels')}</Badge>;
    return (
        <>
            <tr className={archived ? 'opacity-70' : ''} data-game-row={g.id}>
                <Td>
                    <button type="button" onClick={onToggle} aria-expanded={open} className="flex items-center gap-2 text-left">
                        <span aria-hidden="true" className="text-xl">{g.icon}</span>
                        <span>
                            <span className="block font-semibold text-gray-900 dark:text-white">{g.title}</span>
                            <span className="block font-mono text-xs text-gray-400">{g.id}</span>
                        </span>
                    </button>
                </Td>
                <Td className="whitespace-nowrap">{g.category}</Td>
                <Td><span className="flex flex-wrap gap-1">{g.levels.map((l) => <Badge key={l}>{t(`level.${l}`)}</Badge>)}</span></Td>
                <Td>{source}</Td>
                <Td className="whitespace-nowrap text-xs">
                    {t('games.usage', { maps: g.maps.length, assignments: g.active_assignments })}
                </Td>
                <Td><Badge tone={archived ? 'warn' : 'good'}>{t(`games.status.${g.status}`)}</Badge></Td>
                <Td>
                    <div className="flex flex-nowrap justify-end gap-1.5">
                        <a href={`/admin/preview/games/${encodeURIComponent(g.id)}`} target="_blank" rel="noreferrer">
                            <Btn small>{t('games.preview')}</Btn>
                        </a>
                        {canAssign && !archived && <Btn small onClick={onAssign}>{t('games.assign')}</Btn>}
                        {canManage && (archived
                            ? <Btn small disabled={busy} onClick={onRestore}>{t('games.restore')}</Btn>
                            : <Btn small variant="danger" disabled={busy} onClick={onArchive}>{t('games.archive')}</Btn>)}
                    </div>
                </Td>
            </tr>
            {open && (
                <tr>
                    <td colSpan={7} className="bg-gray-50 px-4 py-3 text-sm dark:bg-gray-900/40">
                        <p className="text-gray-700 dark:text-gray-300">{g.description}</p>
                        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-xs text-gray-600 dark:text-gray-400 sm:grid-cols-2">
                            <div><dt className="inline font-semibold">{t('games.engine')}: </dt><dd className="inline">{t(`games.engineKind.${g.engine}`)}</dd></div>
                            <div><dt className="inline font-semibold">{t('games.launch')}: </dt><dd className="inline font-mono">/games/{g.id}</dd></div>
                            {g.note && <div className="sm:col-span-2"><dt className="inline font-semibold">{t('games.note')}: </dt><dd className="inline">{g.note}</dd></div>}
                            <div className="sm:col-span-2">
                                <dt className="inline font-semibold">{t('games.maps')}: </dt>
                                <dd className="inline">{g.maps.length ? g.maps.map((m, i) => <span key={m.id}>{i > 0 && ', '}<Link className="underline" to={`/admin/maps/${m.id}`}>{m.title}</Link></span>) : '—'}</dd>
                            </div>
                        </dl>
                        {g.scenario?.kind === 'withdrawn' && <div className="mt-2"><Notice tone="warn" title={t('games.withdrawnScenario')} /></div>}
                    </td>
                </tr>
            )}
        </>
    );
}

export default GamesRegistryPanel;
