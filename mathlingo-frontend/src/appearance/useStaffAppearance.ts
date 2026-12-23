// src/appearance/useStaffAppearance.ts — в админке действуют настройки
// сотрудника (GET /admin/me → appearance); при уходе из админки — снова
// настройки ученика или гостя.
import { useEffect } from 'react';
import { adminApi } from '../api/adminApi';
import { useAppearance } from './context';

export function useStaffAppearance(): void {
    const { enterStaff, leaveStaff } = useAppearance();
    useEffect(() => {
        let alive = true;
        adminApi.get('/admin/me').then((r) => {
            const me = r.data as { id?: number; appearance?: unknown } | undefined;
            if (alive && r.status < 400 && me && typeof me.id === 'number') enterStaff(me.id, me.appearance ?? null, (a) => adminApi.put('/admin/me/appearance', a));
        }).catch(() => { /* без сессии — останется текущее оформление */ });
        return () => { alive = false; leaveStaff(); };
    }, [enterStaff, leaveStaff]);
}
