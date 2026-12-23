// src/appearance/context.ts — контекст оформления (провайдер — AppearanceProvider.tsx).
import { createContext, useContext } from 'react';
import type { Appearance } from './registry';

export type AppearanceScope = 'guest' | 'student' | 'staff';

export interface AppearanceContextValue {
    appearance: Appearance;
    /** Светлая или тёмная — то, что видно сейчас (для «как в системе» — по ОС). */
    resolved: 'light' | 'dark';
    scope: AppearanceScope;
    setAppearance: (patch: Partial<Appearance>) => void;
    reset: () => void;
    /** Админка: настройки сотрудника действуют, пока смонтирован AdminLayout. */
    enterStaff: (adminId: number, saved: unknown, save: (a: Appearance) => Promise<unknown>) => void;
    leaveStaff: () => void;
}

export const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export function useAppearance(): AppearanceContextValue {
    const ctx = useContext(AppearanceContext);
    if (!ctx) throw new Error('useAppearance must be used within AppearanceProvider');
    return ctx;
}
