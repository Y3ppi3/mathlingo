import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { createGroup, errorInfo, fetchGroups, importGroup, type ImportResult } from '../../api/teacherApi';
import { CARD, FIELD, PRIMARY, useLoad } from './common';
import AccessLine from './AccessLine';
import ImportReport from './ImportReport';
import { importErrorKey } from './importError';
import ListInput from './ListInput';
import Screen from './Screen';

export default function TeacherGroupsPage() {
    const { t } = useTranslation('studentPlatform');
    const [state, , retry] = useLoad(fetchGroups);
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const navigate = useNavigate();
    const [list, setList] = useState('');
    const [report, setReport] = useState<ImportResult | null>(null);

    // Группа и приглашения одним действием. Личные ссылки показываются один раз,
    // поэтому без почты остаёмся на странице, пока их не скачали.
    const upload = async () => {
        setBusy(true);
        setError('');
        try {
            const result = await importGroup(name.trim(), list);
            if (result.links.length === 0 && result.errors.length === 0) navigate(`/teacher/groups/${result.group.id}`);
            else setReport(result);
        } catch (err) {
            setError(t(importErrorKey(err)));
        }
        setBusy(false);
    };

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (!name.trim()) return;
        if (list.trim()) { await upload(); return; }
        setBusy(true);
        setError('');
        try {
            const group = await createGroup(name.trim());
            navigate(`/teacher/groups/${group.id}`);
        } catch (err) {
            const { code, message } = errorInfo(err);
            setError(code === 'subscription_required' ? t('tariffs.required') : message ?? t('teacher.error'));
            setBusy(false);
        }
    };

    return (
        <Screen state={state} retry={retry}>
            {(groups) => (
                <>
                    <h1 className="text-2xl font-extrabold">{t('teacher.title')}</h1>
                    <AccessLine />
                    <form onSubmit={submit} className={`${CARD} space-y-3`}>
                        <label className="block text-sm font-bold">
                            {t('teacher.groupName')}
                            <input className={`${FIELD} mt-1 font-normal`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
                        </label>
                        <details data-testid="with-list">
                            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-brand dark:text-brand-light">{t('roster.withList')}</summary>
                            <ListInput value={list} onChange={setList} />
                        </details>
                        <button type="submit" className={PRIMARY} disabled={busy || !name.trim()}>{t('teacher.create')}</button>
                    </form>
                    {report && (
                        <div className="space-y-2">
                            <ImportReport result={report} />
                            <Link to={`/teacher/groups/${report.group.id}`} className="inline-flex min-h-11 items-center font-bold text-brand dark:text-brand-light">{t('roster.open', { group: report.group.name })}</Link>
                        </div>
                    )}
                    {error && <p role="alert" className="text-cardinal dark:text-red-400">{error}</p>}
                    {groups.length === 0 && <p className="text-gray-500 dark:text-gray-400">{t('teacher.empty')}</p>}
                    <ul className="space-y-2">
                        {groups.map((g) => (
                            <li key={g.id}>
                                <Link to={`/teacher/groups/${g.id}`} className={`${CARD} block hover:border-brand dark:hover:border-brand`}>
                                    <span className="block break-words font-extrabold">{g.name}</span>
                                    <span className="text-sm text-gray-500 dark:text-gray-400">
                                        {t('teacher.students', { n: g.member_count })} · {t('teacher.assignmentsCount', { n: g.active_assignments })}
                                        {g.archived && ` · ${t('teacher.archived')}`}
                                    </span>
                                </Link>
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </Screen>
    );
}
