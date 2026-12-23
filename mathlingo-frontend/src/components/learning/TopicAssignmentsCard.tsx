// src/components/learning/TopicAssignmentsCard.tsx
//
// Заданные темы на дашборде (ВКР-14): кто задал, срок и следующий шаг. Без
// назначений карточки нет; ошибка загрузки дашборд не портит.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getMyAssignments, type MyAssignment } from '../../api/studentApi';
import { serverDate } from '../../api/teacherApi';
import { topicPath } from '../../features/assignments/topicPath';

export default function TopicAssignmentsCard() {
    const { t, i18n } = useTranslation('learning');
    const [items, setItems] = useState<MyAssignment[]>([]);

    useEffect(() => {
        let alive = true;
        getMyAssignments()
            .then((all) => {
                if (alive) setItems(all.filter((a) => a.content_type === 'topic' && (a.status === 'active' || a.status === 'unavailable')));
            })
            .catch(() => {});
        return () => { alive = false; };
    }, []);

    if (items.length === 0) return null;

    return (
        <section className="card-soft mb-8 space-y-4 p-5" data-testid="topic-assignments">
            <h2 className="font-extrabold text-gray-900 dark:text-white">{t('assignments.topicsTitle')}</h2>
            {items.map((a) => {
                const next = a.status === 'active' ? a.stages.find((s) => s.status === 'available' && topicPath(s)) : undefined;
                const due = a.due_at ? serverDate(a.due_at) : null;
                return (
                    <article key={a.id} className="flex flex-wrap items-center justify-between gap-3" data-testid="topic-assignment">
                        <div className="min-w-0 break-words">
                            <p className="font-bold text-gray-900 dark:text-white">{a.title}</p>
                            <p className="text-sm text-gray-500 dark:text-gray-400">
                                {a.teacher ? t('assignments.teacher', { name: a.teacher }) : t('assignments.byStaff')}
                                {due && ` · ${t('assignments.due', { date: due.toLocaleDateString(i18n.language) })}`}
                                {due && due.getTime() < Date.now() && (
                                    <span className="font-bold text-amber-700 dark:text-amber-300"> · {t('assignments.overdue')}</span>
                                )}
                            </p>
                            {a.note && <p className="text-sm text-gray-600 dark:text-gray-300">{a.note}</p>}
                            {a.state === 'failed' && <p className="text-sm text-amber-700 dark:text-amber-300">{t('assignments.failed')}</p>}
                            {a.status === 'unavailable' && <p className="text-sm text-amber-700 dark:text-amber-300">{t('assignments.problem.topic_unavailable')}</p>}
                        </div>
                        {next && (
                            <Link to={topicPath(next)!} className="btn-3d min-h-11 content-center border-brand-deep bg-brand px-4 text-white hover:bg-brand-dark" data-testid="topic-next">
                                {t(`pilot.step.${next.key as 'practice'}`)}
                            </Link>
                        )}
                    </article>
                );
            })}
        </section>
    );
}
