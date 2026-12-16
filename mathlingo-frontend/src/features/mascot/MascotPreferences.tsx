// src/features/mascot/MascotPreferences.tsx
//
// Настройки внешнего вида Чубзика для текущего аккаунта.
//
//  • Источник — поле mascot профиля из AuthContext (GET /api/me). Своего
//    состояния авторизации и копии профиля в браузере здесь нет.
//  • Гость и аккаунт без выбора — классический вид.
//  • save(): оптимистично обновляет профиль в AuthContext (все Чубзики на
//    странице перерисуются сразу), затем PUT /api/me/mascot. Ошибка —
//    откат к прежнему значению и исключение для формы. Ответ, пришедший
//    после выхода или смены аккаунта, отбрасывается.
//  • Персональный favicon — <DynamicFavicon /> ниже.
import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import { useAuth } from '../../context/AuthContext';
import { updateMascotPreferences } from '../../api/studentApi';
import { DEFAULT_APPEARANCE } from '../../components/mascot/catalog';
import { MascotAppearanceContext, resolveAppearance, type MascotAppearance } from './appearanceContext';
import { MascotPreferencesContext, type MascotPreferencesValue } from './mascotPreferencesContext';
import DynamicFavicon from './DynamicFavicon';

/** Внешний вид → тело запроса: значения по умолчанию храним как null. */
function toPayload(a: MascotAppearance) {
    return {
        palette: a.palette === DEFAULT_APPEARANCE.palette ? null : a.palette,
        style: a.style === DEFAULT_APPEARANCE.style ? null : a.style,
        animations: a.animations === DEFAULT_APPEARANCE.animations ? null : a.animations,
    };
}

export function MascotPreferencesProvider({ children }: { children: ReactNode }) {
    const { user, status, setUser } = useAuth();
    const appearance = useMemo(
        () => (status === 'authenticated' ? resolveAppearance(user?.mascot) : { ...DEFAULT_APPEARANCE }),
        [status, user?.mascot],
    );
    // Последний запрос побеждает: более ранний ответ не перетирает новый выбор.
    const seq = useRef(0);
    const userRef = useRef(user);
    userRef.current = user;

    const save = useCallback(async (next: MascotAppearance) => {
        const owner = userRef.current;
        if (!owner) throw new Error('not authenticated');
        const previous = owner.mascot ?? null;
        const payload = toPayload(next);
        const mine = ++seq.current;
        setUser({ ...owner, mascot: payload });
        try {
            const saved = await updateMascotPreferences(payload);
            const current = userRef.current;
            if (mine !== seq.current || !current || current.id !== owner.id) return;
            setUser({ ...current, mascot: saved });
        } catch (error) {
            const current = userRef.current;
            if (mine === seq.current && current && current.id === owner.id) {
                setUser({ ...current, mascot: previous });
            }
            throw error;
        }
    }, [setUser]);

    const value = useMemo<MascotPreferencesValue>(
        () => ({ appearance, canSave: status === 'authenticated', save }),
        [appearance, status, save],
    );

    return (
        <MascotPreferencesContext.Provider value={value}>
            <MascotAppearanceContext.Provider value={appearance}>
                {children}
                <DynamicFavicon appearance={appearance} />
            </MascotAppearanceContext.Provider>
        </MascotPreferencesContext.Provider>
    );
}
