// Назначения группы: выдать и отозвать. Общий блок преподавателя и вуза; список
// учеников (выбор получателей и статусы) есть только у преподавателя.
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { serverDate, type CatalogItem, type GroupAssignment } from '../../api/teacherApi';
import { CARD, FIELD, PRIMARY, QUIET } from './common';

const keyOf = (item: CatalogItem) => `${item.content_type}:${item.content_id}`;
const CHOICE = 'flex min-h-11 items-center gap-2 text-sm';

export default function AssignmentsSection({ assignments, canAssign, busy, members, loadCatalog, onAssign, onWithdraw }: {
    assignments: GroupAssignment[];
    canAssign: boolean;
    busy: boolean;
    members?: { id: number; username: string }[];
    loadCatalog: () => Promise<CatalogItem[]>;
    /** true — назначение выдано, форму можно очистить. studentIds null — всей группе. */
    onAssign: (item: CatalogItem, dueAt: string | null, studentIds: number[] | null) => Promise<boolean>;
    onWithdraw: (assignmentId: number) => void;
}) {
    const { t, i18n } = useTranslation('studentPlatform');
    const [catalog, setCatalog] = useState<CatalogItem[]>([]);
    const [chosen, setChosen] = useState('');
    const [due, setDue] = useState('');
    const [single, setSingle] = useState(false);
    const [picked, setPicked] = useState<number[]>([]);

    useEffect(() => {
        let alive = true;
        loadCatalog().then((items) => { if (alive) setCatalog(items); }).catch(() => {});
        return () => { alive = false; };
    }, [loadCatalog]);

    const item = catalog.find((c) => keyOf(c) === chosen);
    // Отдельным ученикам назначаются только темы.
    const canPick = item?.content_type === 'topic' && Boolean(members?.length);
    const studentIds = canPick && single ? picked.filter((id) => members!.some((m) => m.id === id)) : null;
    const sections = [...new Set(catalog.filter((c) => c.content_type === 'topic').map((c) => c.section!))];
    const other = catalog.filter((c) => c.content_type !== 'topic');
    const option = (c: CatalogItem) => <option key={keyOf(c)} value={keyOf(c)}>{c.title}</option>;
    const date = (value: string) => serverDate(value).toLocaleDateString(i18n.language);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        // Срок — конец выбранного дня по часам того, кто назначает.
        if (item && await onAssign(item, due ? new Date(`${due}T23:59:00`).toISOString() : null, studentIds)) {
            setChosen('');
            setDue('');
            setSingle(false);
            setPicked([]);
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
                            {sections.map((section) => (
                                <optgroup key={section} label={section}>
                                    {catalog.filter((c) => c.content_type === 'topic' && c.section === section).map(option)}
                                </optgroup>
                            ))}
                            {other.length > 0 && <optgroup label={t('teacher.mapsAndGames')}>{other.map(option)}</optgroup>}
                        </select>
                    </label>
                    {canPick && (
                        <fieldset>
                            <legend className="text-sm font-bold">{t('teacher.toWhom')}</legend>
                            <div className="flex flex-wrap gap-x-4">
                                {[false, true].map((value) => (
                                    <label key={String(value)} className={CHOICE}>
                                        <input type="radio" name="recipients" checked={single === value} onChange={() => setSingle(value)} />
                                        {t(value ? 'teacher.chosenStudents' : 'teacher.wholeGroup')}
                                    </label>
                                ))}
                            </div>
                            {single && (
                                <div className="max-h-56 overflow-y-auto" data-testid="recipients">
                                    {members!.map((m) => (
                                        <label key={m.id} className={CHOICE}>
                                            <input type="checkbox" checked={picked.includes(m.id)}
                                                onChange={(e) => setPicked(e.target.checked ? [...picked, m.id] : picked.filter((id) => id !== m.id))} />
                                            <span className="min-w-0 break-all">{m.username}</span>
                                        </label>
                                    ))}
                                </div>
                            )}
                        </fieldset>
                    )}
                    <label className="block text-sm font-bold">
                        {t('teacher.due')}
                        <input type="date" className={`${FIELD} mt-1 font-normal`} value={due} onChange={(e) => setDue(e.target.value)} />
                    </label>
                    <button type="submit" className={PRIMARY} disabled={busy || !item || studentIds?.length === 0}>{t('teacher.assign')}</button>
                </form>
            )}
            {assignments.map((a) => {
                const late = a.due_at && serverDate(a.due_at).getTime() < Date.now();
                return (
                    <div key={a.id} className="border-t border-gray-100 pt-2 dark:border-slate-700" data-testid="assignment">
                        <div className="flex items-center justify-between gap-3">
                            <span className="min-w-0 break-words">
                                <span className="font-bold">{a.title}</span>
                                <span className="block text-sm text-gray-500 dark:text-gray-400">
                                    {t('teacher.done', { done: a.completed, total: a.recipients })}
                                    {a.due_at && ` · ${t('teacher.dueDate', { date: date(a.due_at) })}`}
                                    {a.personal && ` · ${t('teacher.personal')}`}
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
                        {a.students && a.students.length > 0 && (
                            <details className="text-sm" data-testid="assignment-students">
                                <summary className="min-h-11 cursor-pointer content-center font-bold text-brand dark:text-brand-light">
                                    {t('teacher.statuses')}
                                </summary>
                                <ul className="space-y-1">
                                    {a.students.map((s) => (
                                        <li key={s.id} className="flex flex-wrap justify-between gap-x-3" data-state={s.state}>
                                            <span className="min-w-0 break-all">{s.username}</span>
                                            <span className="text-gray-500 dark:text-gray-400">
                                                {t(`teacher.state.${s.state}`)}
                                                {s.completed_at && ` · ${date(s.completed_at)}`}
                                                {late && s.state !== 'completed' && (
                                                    <span className="font-bold text-amber-700 dark:text-amber-300"> · {t('teacher.overdue')}</span>
                                                )}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </details>
                        )}
                    </div>
                );
            })}
        </section>
    );
}
