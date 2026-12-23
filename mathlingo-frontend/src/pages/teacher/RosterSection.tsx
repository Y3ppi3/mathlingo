// Список группы: загрузка, статусы приглашений, повторная отправка и личные ссылки.
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
    addToList, fetchGroup, personalLink, removeFromList, sendList, type GroupDetail, type ImportResult, type RosterRow,
} from '../../api/teacherApi';
import { CARD, FIELD, PRIMARY, QUIET } from './common';
import ImportReport from './ImportReport';
import { importErrorKey } from './importError';
import ListInput from './ListInput';

const TONE: Record<RosterRow['status'], string> = {
    joined: 'text-feather-shade dark:text-feather', failed: 'text-cardinal dark:text-red-400',
    left: 'text-gray-500', invited: 'text-gray-500 dark:text-gray-400',
    pending: 'text-amber-700 dark:text-amber-300', not_sent: 'text-amber-700 dark:text-amber-300',
};

export default function RosterSection({ group, onChange }: { group: GroupDetail; onChange: (group: GroupDetail) => void }) {
    const { t } = useTranslation('studentPlatform');
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [report, setReport] = useState<ImportResult | null>(null);
    const [link, setLink] = useState<{ row: number; url: string } | null>(null);
    const [confirm, setConfirm] = useState<number | null>(null);

    const run = async (action: () => Promise<void>) => {
        setBusy(true);
        setError('');
        try {
            await action();
        } catch (err) {
            setError(t(importErrorKey(err)));
        } finally {
            setBusy(false);
        }
    };

    const upload = (e: FormEvent) => {
        e.preventDefault();
        void run(async () => {
            const result = await addToList(group.id, text);
            setReport(result);
            setText('');
            onChange(result.group);
        });
    };

    const rows = group.roster;
    const joined = rows.filter((r) => r.status === 'joined').length;
    const unsent = rows.filter((r) => ['pending', 'failed', 'not_sent'].includes(r.status)).length;
    const mail = group.email_available && !group.archived;

    return (
        <section className={`${CARD} space-y-3`} data-testid="roster">
            <h2 className="font-extrabold">{t('roster.title')}</h2>
            {!group.archived && (
                <form onSubmit={upload} className="space-y-2">
                    <ListInput value={text} onChange={setText} />
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t(group.email_available ? 'roster.willSend' : 'roster.noMail')}</p>
                    <button type="submit" className={PRIMARY} disabled={busy || !text.trim()}>{t('roster.upload')}</button>
                </form>
            )}
            {error && <p role="alert" className="text-sm text-cardinal dark:text-red-400">{error}</p>}
            {report && <ImportReport result={report} />}
            {rows.length > 0 && (
                <>
                    <p className="text-sm font-bold" data-testid="roster-summary">{t('roster.summary', { joined, total: rows.length })}</p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className={QUIET} disabled={busy}
                            onClick={() => void run(async () => onChange(await fetchGroup(group.id)))}>{t('roster.refresh')}</button>
                        {mail && unsent > 0 && (
                            <button type="button" className={QUIET} disabled={busy} data-testid="send-unsent"
                                onClick={() => void run(async () => onChange(await sendList(group.id)))}>{t('roster.sendUnsent', { n: unsent })}</button>
                        )}
                    </div>
                    <ul className="divide-y divide-gray-100 dark:divide-slate-700">
                        {rows.map((r) => (
                            <li key={r.id} className="space-y-1 py-2" data-testid="roster-row" data-status={r.status}>
                                <p className="min-w-0 break-words">
                                    <span className="font-bold">{r.name ?? r.email}</span>
                                    {r.name && <span className="block break-all text-sm text-gray-500 dark:text-gray-400">{r.email}</span>}
                                </p>
                                <p className={`text-sm font-bold ${TONE[r.status]}`}>
                                    {t(`roster.status.${r.status}`)}{r.username && ` · ${r.username}`}
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    {!group.archived && r.status !== 'joined' && r.status !== 'left' && (
                                        <>
                                            <button type="button" className={QUIET} disabled={busy}
                                                onClick={() => void run(async () => {
                                                    const made = await personalLink(group.id, r.id);
                                                    setLink({ row: r.id, url: `${window.location.origin}/join#code=${made.code}` });
                                                })}>{t('roster.link')}</button>
                                            {mail && r.status === 'invited' && (
                                                <button type="button" className={QUIET} disabled={busy}
                                                    onClick={() => void run(async () => onChange(await sendList(group.id, [r.id])))}>{t('roster.resend')}</button>
                                            )}
                                        </>
                                    )}
                                    <button type="button" className={QUIET} disabled={busy}
                                        onClick={() => {
                                            if (confirm !== r.id) { setConfirm(r.id); return; }
                                            setConfirm(null);
                                            void run(async () => onChange(await removeFromList(group.id, r.id)));
                                        }}>{confirm === r.id ? t('roster.removeConfirm') : t('roster.remove')}</button>
                                </div>
                                {link?.row === r.id && (
                                    <input readOnly className={FIELD} value={link.url} aria-label={t('roster.link')}
                                        data-testid="personal-link" onFocus={(e) => e.target.select()} />
                                )}
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </section>
    );
}
