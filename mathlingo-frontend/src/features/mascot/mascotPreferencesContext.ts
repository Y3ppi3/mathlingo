// Контекст настроек Чубзика (провайдер — MascotPreferences.tsx).
import { createContext, useContext } from 'react';
import type { MascotAppearance } from './appearanceContext';

export interface MascotPreferencesValue {
    appearance: MascotAppearance;
    /** Можно ли сохранять (вошедший ученик). */
    canSave: boolean;
    save: (next: MascotAppearance) => Promise<void>;
}

export const MascotPreferencesContext = createContext<MascotPreferencesValue | undefined>(undefined);

export function useMascotPreferences(): MascotPreferencesValue {
    const ctx = useContext(MascotPreferencesContext);
    if (!ctx) throw new Error('useMascotPreferences must be used within MascotPreferencesProvider');
    return ctx;
}
