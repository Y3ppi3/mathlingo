import { useEffect, useState } from 'react';
import { fetchRole, type AccountRole } from '../../api/teacherApi';
import { useFeatures } from '../flags/FeaturesContext';

/** Роль вошедшего пользователя; null — функция выключена или ответа ещё нет. */
export function useRole(): AccountRole | null {
    const { isOn } = useFeatures();
    const on = isOn('teacher_accounts');
    const [role, setRole] = useState<AccountRole | null>(null);
    useEffect(() => {
        if (!on) return;
        let alive = true;
        fetchRole().then((r) => { if (alive) setRole(r.role); }).catch(() => {});
        return () => { alive = false; };
    }, [on]);
    return on ? role : null;
}
