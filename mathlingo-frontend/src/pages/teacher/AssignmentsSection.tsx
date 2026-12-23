// Назначения группы: выдать и отозвать. Общий блок преподавателя и вуза.
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { serverDate, type CatalogItem, type GroupAssignment } from '../../api/teacherApi';
import { CARD, FIELD, PRIMARY, QUIET } from './common';

const keyOf = (item: CatalogItem) => `${item.content_type}:${item.content_id}`;

export default function AssignmentsSection({ assignments, canAssign, busy, loadCatalog, onAssign, onWithdraw }: {
    assignments: GroupAssignment[];
    canAssign: boolean;
    busy: boolean;
    loadCatalog: () => Promise<CatalogItem[]>;
    /** true — назначение выдано, форму можно очистить. */
    onAssign: (item: CatalogItem, dueAt: string | null) => Promise<boolean>;
    onWithdraw: (assignmentId: number) => void;
}) {
    const { t, i18n } = useTranslation('studentPlatform');
    const [catalog, setCatalog] = useState<CatalogItem[]>([]);
    const [chosen, setChosen] = useState('');
    const [due, setDue] = useState('');

    useEffect(() => {
        let alive = true;
        loadCatalog().then((items) => { if (alive) setCatalog(items); }).catch(() => {});
        return () => { alive = false; };
    }, [loadCatalog]);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        const item = catalog.find((c) => keyOf(c) === chosen);
        // Срок — конец выбранного дня по часам того, кто назначает.
        if (item && await onAssign(item, due ? new Date(`${due}T23:59:00`).toISOString() : null)) {
            setChosen('');
            setDue('');
        }
    };

    return (
        <section className={`${CARD} space-y-3`}>
            <h2 className="font-extrabold">{t('teacher.assignments')}</h2>
            {canAssign && (
                <form onSubmit={submit} className="space-y-2">
                    <label className="block text-sm font-bold">
                        {t('teacher.what')}
                        <select className={`${FIELD} mt-1 font-normal`} value={chosen} onChange={(e) => setChosen(e.target.value)}>
                            <option value="">{t('teacher.choose')}</option>
                            {catalog.map((c) => <option key={keyOf(c)} value={keyOf(c)}>{c.title}</option>)}
                        </select>
                    </label>
                    <label className="block text-sm font-bold">
                        {t('teacher.due')}
                        <input type="date" className={`${FIELD} mt-1 font-normal`} value={due} onChange={(e) => setDue(e.target.value)} />
                    </label>
                    <button type="submit" className={PRIMARY} disabled={busy || !chosen}>{t('teacher.assign')}</button>
                </form>
            )}
            {assignments.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-3 border-t border-gray-100 pt-2 dark:border-slate-700" data-testid="assignment">
                    <span className="min-w-0 break-words">
                        <span className="font-bold">{a.title}</span>
                        <span className="block text-sm text-gray-500 dark:text-gray-400">
                            {t('teacher.done', { done: a.completed, total: a.recipients })}
                            {a.due_at && ` · ${t('teacher.dueDate', { date: serverDate(a.due_at).toLocaleDateString(i18n.language) })}`}
                            {!a.own && ` · ${t('teacher.byStaff')}`}
                        </span>
                        {a.problem && <span className="block text-sm text-amber-700 dark:text-amber-300">{a.problem.message}</span>}
                    </span>
                    {a.own && (
                        <button type="button" className={QUIET} disabled={busy} onClick={() => onWithdraw(a.id)}>
                            {t('teacher.withdraw')}
                        </button>
                    )}
                </div>
            ))}
        </section>
    );
}
