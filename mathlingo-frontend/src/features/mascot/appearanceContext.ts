// src/features/mascot/appearanceContext.ts
//
// Действующий внешний вид Чубзика для всех экземпляров на странице. Значение
// задаёт MascotPreferencesProvider (из профиля в AuthContext); без провайдера —
// классический вид для гостя. Отдельного хранилища нет: настройки живут на
// сервере и приходят вместе с GET /api/me.
import { createContext, useContext } from 'react';
import { DEFAULT_APPEARANCE, isMascotPalette, isMascotStyle, type MascotPalette, type MascotStyle } from '../../components/mascot/catalog';

export interface MascotAppearance {
    palette: MascotPalette;
    style: MascotStyle;
    /** Анимации включены в аккаунте (OS-настройку reduced motion учитывает CSS). */
    animations: boolean;
}

export const MascotAppearanceContext = createContext<MascotAppearance>(DEFAULT_APPEARANCE);

export function useMascotAppearance(): MascotAppearance {
    return useContext(MascotAppearanceContext);
}

type RawMascot = { palette?: string | null; style?: string | null; animations?: boolean | null } | null | undefined;

/** Значение с сервера → проверенный внешний вид (неизвестные id — по умолчанию). */
export function resolveAppearance(raw: RawMascot): MascotAppearance {
    return {
        palette: isMascotPalette(raw?.palette) ? raw!.palette : DEFAULT_APPEARANCE.palette,
        style: isMascotStyle(raw?.style) ? raw!.style : DEFAULT_APPEARANCE.style,
        animations: typeof raw?.animations === 'boolean' ? raw.animations : DEFAULT_APPEARANCE.animations,
    };
}
