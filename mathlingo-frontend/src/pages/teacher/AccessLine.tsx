// Откуда у преподавателя оплаченный доступ (docs/ROLES.md, docs/TARIFFS.md).
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { dayLabel, fetchTeacherAccess, type TeacherAccess } from '../../api/teacherApi';

export default function AccessLine() {
    const { t, i18n } = useTranslation('studentPlatform');
    const [access, setAccess] = useState<TeacherAccess | null>(null);
    useEffect(() => {
        let alive = true;
        fetchTeacherAccess().then((a) => { if (alive) setAccess(a); }).catch(() => {});
        return () => { alive = false; };
    }, []);
    if (!access || (!access.organization && !access.required && access.source !== 'personal')) return null;
    const date = access.until ? dayLabel(access.until, i18n.language) : '';
    return (
        <p className="break-words text-sm text-gray-500 dark:text-gray-400" data-testid="teacher-access">
            {access.required ? (
                <>
                    <span className="font-bold text-amber-700 dark:text-amber-300">{t('tariffs.required')}</span>{' '}
                    <Link to="/subscription" className="inline-flex min-h-11 items-center font-bold text-brand dark:text-brand-light">{t('tariffs.open')}</Link>
                </>
            ) : access.source === 'personal' ? t('tariffs.until', { date })
                : access.until ? t('subscription.teacherActive', { organization: access.organization, date })
                    : t('subscription.teacherInactive', { organization: access.organization })}
        </p>
    );
}
