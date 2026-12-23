// Откуда у преподавателя оплаченный доступ (docs/ROLES.md).
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dayLabel, fetchTeacherAccess, type TeacherAccess } from '../../api/teacherApi';

export default function AccessLine() {
    const { t, i18n } = useTranslation('studentPlatform');
    const [access, setAccess] = useState<TeacherAccess | null>(null);
    useEffect(() => {
        let alive = true;
        fetchTeacherAccess().then((a) => { if (alive) setAccess(a); }).catch(() => {});
        return () => { alive = false; };
    }, []);
    if (!access?.organization) return null;
    return (
        <p className="break-words text-sm text-gray-500 dark:text-gray-400" data-testid="teacher-access">
            {access.until
                ? t('subscription.teacherActive', { organization: access.organization, date: dayLabel(access.until, i18n.language) })
                : t('subscription.teacherInactive', { organization: access.organization })}
        </p>
    );
}
