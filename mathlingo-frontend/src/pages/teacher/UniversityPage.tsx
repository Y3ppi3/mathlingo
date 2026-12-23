import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { fetchOrganizationGroups } from '../../api/teacherApi';
import { CARD, useLoad } from './common';
import UniversityAccess from './UniversityAccess';
import Screen from './Screen';

export default function UniversityPage() {
    const { t } = useTranslation('studentPlatform');
    const [state, , retry] = useLoad(fetchOrganizationGroups);
    return (
        <Screen state={state} retry={retry}>
            {({ organization, teachers }) => (
                <>
                    <h1 className="break-words text-2xl font-extrabold">{organization?.name ?? t('university.title')}</h1>
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t('university.intro')}</p>
                    {organization && <UniversityAccess onTeachersChanged={retry} />}
                    {teachers.length === 0 && <p className={CARD}>{t('university.noTeachers')}</p>}
                    {teachers.map((teacher) => (
                        <section key={teacher.id} className={`${CARD} space-y-1`} data-testid="organization-teacher">
                            <h2 className="break-words font-extrabold">{teacher.username}</h2>
                            {teacher.groups.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">{t('teacher.empty')}</p>}
                            {teacher.groups.map((g) => (
                                <Link key={g.id} to={`/university/groups/${g.id}`} data-testid="organization-group"
                                    className="flex min-h-11 flex-col justify-center break-words rounded-2xl border-2 border-gray-100 px-3 py-1 text-sm hover:border-brand dark:border-slate-700">
                                    <span className="font-bold">{g.name}</span>
                                    <span className="text-gray-500 dark:text-gray-400">
                                        {t('teacher.students', { n: g.member_count })} · {t('teacher.assignmentsCount', { n: g.active_assignments })}
                                        {g.archived && ` · ${t('teacher.archived')}`}
                                    </span>
                                </Link>
                            ))}
                        </section>
                    ))}
                </>
            )}
        </Screen>
    );
}
