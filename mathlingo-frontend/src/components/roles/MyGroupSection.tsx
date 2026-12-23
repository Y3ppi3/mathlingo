// Своя группа в настройках профиля и выход из неё (в два нажатия).
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchMyGroup, leaveMyGroup, type MyGroup } from '../../api/teacherApi';
import { useFeatures } from '../../features/flags/FeaturesContext';

export default function MyGroupSection() {
    const { t } = useTranslation('studentPlatform');
    const on = useFeatures().isOn('teacher_accounts');
    const [group, setGroup] = useState<MyGroup | null>(null);
    const [left, setLeft] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        if (!on) return;
        let alive = true;
        fetchMyGroup().then((r) => { if (alive) setGroup(r.group); }).catch(() => {});
        return () => { alive = false; };
    }, [on]);

    if (!on || (!group && !left)) return null;

    const leave = async () => {
        if (!confirm) { setConfirm(true); return; }
        setBusy(true);
        setFailed(false);
        try {
            await leaveMyGroup();
            setGroup(null);
            setLeft(true);
        } catch {
            setFailed(true);
        } finally {
            setBusy(false);
            setConfirm(false);
        }
    };

    return (
        <section className="card-soft mt-6 space-y-3 p-6" data-testid="my-group">
            <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">{t('myGroup.title')}</h2>
            {left && <p role="status" className="text-sm text-gray-700 dark:text-gray-200">{t('myGroup.left')}</p>}
            {group && (
                <>
                    <p className="break-words text-sm text-gray-700 dark:text-gray-200">
                        {group.teacher ? t('myGroup.in', { group: group.name, teacher: group.teacher }) : t('myGroup.staff', { group: group.name })}
                    </p>
                    {group.can_leave && (
                        <>
                            <p className="text-sm text-gray-500 dark:text-gray-400">{t('myGroup.note')}</p>
                            <button type="button" disabled={busy} onClick={leave}
                                className="min-h-11 rounded-2xl border-2 border-cardinal/40 px-4 text-sm font-bold text-cardinal disabled:opacity-50 dark:text-red-400">
                                {confirm ? t('myGroup.confirm') : t('myGroup.leave')}
                            </button>
                        </>
                    )}
                    {failed && <p role="alert" className="text-sm text-cardinal dark:text-red-400">{t('teacher.error')}</p>}
                </>
            )}
        </section>
    );
}
