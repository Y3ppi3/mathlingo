// src/components/admin/learning/MapsPanel.tsx — список учебных карт.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminHasRole } from '../../../utils/auth';
import { errorText, learningAdmin, type MapSummary } from '../../../api/learningAdminApi';
import { Badge, Btn, Empty, LoadError, Loading, Notice, PageHeader, Table, Td } from './ui';
import { mapStatusTone, useFormatDate } from './helpers';

const MapsPanel = () => {
    const { t } = useTranslation('adminLearning');
    const navigate = useNavigate();
    const fmt = useFormatDate();
    const canManage = adminHasRole('superadmin', 'content_manager');
    const [maps, setMaps] = useState<MapSummary[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [showArchived, setShowArchived] = useState(false);

    const load = useCallback(() => {
        setError(null);
        learningAdmin.maps().then(setMaps).catch((e) => setError(errorText(e, t('maps.loadFailed'))));
    }, [t]);
    useEffect(load, [load]);

    if (error) return <div className="p-6"><LoadError message={error} onRetry={load} /></div>;
    if (!maps) return <div className="p-6"><Loading /></div>;
    const visible = maps.filter((m) => showArchived || m.status !== 'archived');
    const hasDefault = maps.some((m) => m.is_default && m.status === 'published');

    return (
        <div className="space-y-5 p-4 sm:p-6">
            <PageHeader title={t('maps.title')} subtitle={t('maps.subtitle')}
                        actions={canManage && <Btn variant="primary" onClick={() => navigate('/admin/maps/new')}>{t('maps.new')}</Btn>} />
            {!hasDefault && <Notice tone="info" title={t('maps.noDefaultTitle')}>{t('maps.noDefault')}</Notice>}
            <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                {t('maps.showArchived')}
            </label>
            {visible.length === 0 ? (
                <Empty title={t('maps.empty')} hint={t('maps.emptyHint')}
                       action={canManage && <Btn variant="primary" onClick={() => navigate('/admin/maps/new')}>{t('maps.new')}</Btn>} />
            ) : (
                <Table label={t('maps.title')} head={[t('maps.col.map'), t('common.level'), t('common.status'), t('maps.col.stages'), t('maps.col.assignments'), t('maps.col.updated')]}>
                    {visible.map((m) => (
                        <tr key={m.id} data-map-row={m.id}>
                            <Td>
                                <Link to={`/admin/maps/${m.id}`} className="font-semibold text-gray-900 underline-offset-2 hover:underline dark:text-white">{m.title}</Link>
                                <div className="mt-1 flex flex-wrap gap-1">
                                    {m.is_default && <Badge tone="info">{t('maps.default')}</Badge>}
                                    {m.has_unpublished_changes && m.status !== 'archived' && m.published_version > 0 && <Badge tone="warn">{t('maps.unpublishedChanges')}</Badge>}
                                    {m.draft_errors > 0 && m.status !== 'archived' && <Badge tone="bad">{t('maps.draftErrors', { count: m.draft_errors })}</Badge>}
                                    {m.live_problems.length > 0 && <Badge tone="bad" title={m.live_problems.map((p) => p.message).join('\n')}>{t('maps.liveProblems')}</Badge>}
                                </div>
                            </Td>
                            <Td>{m.level ? t(`level.${m.level}`) : t('level.any')}</Td>
                            <Td>
                                <Badge tone={mapStatusTone(m)}>{t(`maps.status.${m.status}`)}</Badge>
                                {m.published_version > 0 && <span className="ml-1 text-xs text-gray-500">v{m.published_version}</span>}
                            </Td>
                            <Td>{m.stage_count}</Td>
                            <Td>{m.active_assignments}</Td>
                            <Td className="whitespace-nowrap text-xs">{fmt(m.updated_at ?? m.created_at)}</Td>
                        </tr>
                    ))}
                </Table>
            )}
        </div>
    );
};

export default MapsPanel;
