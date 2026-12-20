// src/hooks/useUser.ts
//
// Тонкая обёртка над AuthContext: профиль хранится только там.
// Раньше у каждой копии хука был свой useState, засеянный из localStorage, —
// навбар, Dashboard и профиль могли показывать разные (в том числе чужие,
// оставшиеся от прошлого входа) данные. См. комментарий в AuthContext.
import { useCallback } from 'react';
import { AxiosError } from 'axios';
import { useAuth, type AuthUser } from '../context/AuthContext';
import { api } from '../api/studentApi';

export type User = AuthUser;

export function useUser() {
    const { status, user, refreshAuth, setUser } = useAuth();

    // «Сессия ещё проверяется» или «вход подтверждён, профиль ещё грузится».
    const loading = status === 'loading' || (status === 'authenticated' && !user);

    const updateUserProfile = useCallback(async (data: { username?: string; avatarId?: number | null }) => {
        if (!user) {
            throw new Error("Пользователь не авторизован");
        }
        try {
            // Через общий axios-инстанс: PUT нужен X-CSRF-Token.
            const response = await api.put<AuthUser & { message?: string }>('/api/me/update', data);
            // Ответ PUT не содержит level и locale (и содержит лишний
            // message) — переносим только поля профиля поверх текущего.
            const { id, username, email, avatarId } = response.data;
            const updated: AuthUser = { ...user, id, username, email, avatarId };
            setUser(updated);
            return { success: true, data: updated };
        } catch (err) {
            const axiosErr = err as AxiosError<{ detail?: string }>;
            const message = axiosErr.response?.data?.detail
                || axiosErr.message
                || "Не удалось обновить профиль";
            throw new Error(message, { cause: err });
        }
    }, [user, setUser]);

    const refreshUserData = useCallback(() => refreshAuth(), [refreshAuth]);

    return {
        user,
        loading,
        error: null as string | null,
        getAvatarUrl: (avatarId?: number | null) => avatarId ? `/avatars/${avatarId}.png` : undefined,
        updateUserProfile,
        refreshUserData,
    };
}
