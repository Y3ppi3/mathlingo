// Итог загрузки: сколько добавлено, что не разобрано и личные ссылки (без почты).
import { useTranslation } from 'react-i18next';
import type { ImportResult } from '../../api/teacherApi';
import { linksCsv } from '../../features/roles/rosterFile';
import { QUIET } from './common';

export default function ImportReport({ result }: { result: Pick<ImportResult, 'added' | 'known' | 'errors' | 'links'> }) {
    const { t } = useTranslation('studentPlatform');

    const download = () => {
        const csv = linksCsv(result.links, window.location.origin, [t('roster.colName'), t('roster.colEmail'), t('roster.colLink')]);
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'mathlingo-invites.csv';
        a.click();
        URL.revokeObjectURL(url);
    };

    return (
        <div role="status" className="space-y-2 rounded-2xl border-2 border-gray-100 p-3 text-sm dark:border-slate-700" data-testid="import-report">
            <p className="font-bold">{t('roster.added', { n: result.added, known: result.known })}</p>
            {result.errors.length > 0 && (
                <ul className="list-disc pl-5">
                    {result.errors.map((e) => <li key={e.line}>{t('roster.line', { n: e.line })}: {t(`roster.error.${e.reason}`)}</li>)}
                </ul>
            )}
            {result.links.length > 0 && (
                <>
                    <p className="text-gray-500 dark:text-gray-400">{t('roster.linksOnce')}</p>
                    <button type="button" className={QUIET} onClick={download} data-testid="download-links">
                        {t('roster.download', { n: result.links.length })}
                    </button>
                </>
            )}
        </div>
    );
}
