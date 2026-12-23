// src/context/AuthContext.tsx
//
// Единственный источник правды о сессии студента И о его профиле.
//
// Раньше профиль жил в нескольких местах сразу: у каждой копии useUser был
// свой useState, засеянный из кеша в localStorage, а AuthContext знал только
// флаг isAuthenticated. Отсюда два бага:
//   - BUG-002: после входа шапка показывала заглушку вместо аватара. login()
//     не загружал профиль, в dev-режиме ещё и рассылал ответ /api/login/
//     ({message: …}) как «данные пользователя», а кеш в localStorage
//     переживал истёкшую сессию — после повторного входа (или входа в другой
//     аккаунт) компоненты брали устаревший/чужой профиль и не перезапрашивали.
//   - NAV-006: при наличии кеша в localStorage сессия сразу считалась
//     действующей, до ответа сервера.
// Теперь статус и профиль появляются только из ответа GET /api/me и
// хранятся здесь, в памяти. Токен сессии — по-прежнему только httpOnly-кука.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { purgeLegacyUserStorage } from "../utils/legacyStorage";
import { api } from "../api/studentApi";
import { API_BASE } from "../config/apiBase";
import { broadcastAuthChanged, onAuthChangedElsewhere, onSessionExpired } from "./authSignal";

export interface AuthUser {
    id: number;
    username: string;
    email: string;
    // null — аватар снят; undefined — поле не пришло.
    avatarId?: number | null;
    // Учебный уровень (User.LEVELS на бэкенде).
    level?: 'school' | 'student' | 'advanced';
    // Язык интерфейса, сохранённый в аккаунте (User.LOCALES); null — не выбирался.
    locale?: string | null;
    // Оформление (PUT /api/me/appearance); null — не выбиралось.
    appearance?: unknown;
    // Внешний вид Чубзика (PUT /api/me/mascot); null в поле — по умолчанию.
    mascot?: { palette: string | null; style: string | null; animations: boolean | null } | null;
}

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextType {
    status: AuthStatus;
    // Совместимость со старым API: null — сессия ещё проверяется.
    isAuthenticated: boolean | null;
    user: AuthUser | null;
    // Вызывается после успешного POST /api/login/: подтягивает профиль.
    // Возвращает false, если сессию подтвердить не удалось.
    login: () => Promise<boolean>;
    logout: () => Promise<void>;
    // Перечитать сессию и профиль с сервера; возвращает профиль или null.
    refreshAuth: () => Promise<AuthUser | null>;
    // Положить свежий профиль (например, из ответа PUT /api/me/update).
    setUser: (user: AuthUser) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [status, setStatus] = useState<AuthStatus>('loading');
    const [user, setUserState] = useState<AuthUser | null>(null);
    const navigate = useNavigate();

    // Поколение сессии: увеличивается при выходе. Ответ /api/me, пришедший
    // после logout (или от предыдущего входа), не должен «воскресить» профиль.
    const generationRef = useRef(0);
    // Один «летящий» /api/me на всё приложение (StrictMode, параллельные
    // вызовы login/refresh).
    const inFlightRef = useRef<Promise<AuthUser | null> | null>(null);

    const refreshAuth = useCallback((): Promise<AuthUser | null> => {
        if (inFlightRef.current) return inFlightRef.current;
        const generation = generationRef.current;
        // Через общий axios-инстанс: его перехватчик забирает X-CSRF-Token,
        // который бэкенд выдаёт именно на GET /api/me.
        const request = api.get<AuthUser>("/api/me")
            .then((response) => {
                if (generation !== generationRef.current) return null;
                setUserState(response.data);
                setStatus('authenticated');
                return response.data;
            })
            .catch(() => {
                // 401 (нет сессии / истекла / отозвана) и сетевые ошибки —
                // пользователь не авторизован.
                if (generation !== generationRef.current) return null;
                setUserState(null);
                setStatus('unauthenticated');
                purgeLegacyUserStorage();
                return null;
            })
            .finally(() => {
                if (inFlightRef.current === request) inFlightRef.current = null;
            });
        inFlightRef.current = request;
        return request;
    }, []);

    useEffect(() => {
        // Старый кеш профиля не читается — убираем его сразу при старте, а не
        // только при выходе: персональные данные не должны лежать в браузере.
        purgeLegacyUserStorage();
        void refreshAuth();
    }, [refreshAuth]);

    // Вход/выход в другой вкладке: перечитываем сессию, отбрасывая
    // «летящий» запрос старой сессии. Профиль в канал не передаётся.
    useEffect(() => onAuthChangedElsewhere(() => {
        generationRef.current += 1;
        inFlightRef.current = null;
        void refreshAuth();
    }), [refreshAuth]);

    // 401 на обычном API-запросе: сессия истекла посреди работы.
    const statusRef = useRef(status);
    useEffect(() => { statusRef.current = status; }, [status]);
    useEffect(() => onSessionExpired(() => {
        if (statusRef.current === 'authenticated') void refreshAuth();
    }), [refreshAuth]);

    const login = useCallback(async (): Promise<boolean> => {
        // Кука уже выставлена ответом /api/login/; профиль прошлого аккаунта
        // (если он почему-то остался) сбрасываем до загрузки нового.
        generationRef.current += 1;
        inFlightRef.current = null;
        setUserState(null);
        purgeLegacyUserStorage();
        const profile = await refreshAuth();
        if (profile) broadcastAuthChanged();
        return profile !== null;
    }, [refreshAuth]);

    const logout = useCallback(async (): Promise<void> => {
        generationRef.current += 1;
        inFlightRef.current = null;
        try {
            // httpOnly-куку может удалить только бэкенд.
            await fetch(`${API_BASE}/api/logout/`, {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
            });
        } catch (error) {
            console.error("Ошибка при выходе:", error);
        }
        // Ещё раз после ответа: /api/me, начатый ПОКА шёл выход (например,
        // первичная проверка сессии при открытии /logout — эффект страницы
        // срабатывает раньше эффекта провайдера), не должен вернуть профиль.
        generationRef.current += 1;
        inFlightRef.current = null;
        setUserState(null);
        setStatus('unauthenticated');
        purgeLegacyUserStorage();
        broadcastAuthChanged();
        navigate("/login");
    }, [navigate]);

    const setUser = useCallback((next: AuthUser) => {
        setUserState(next);
    }, []);

    const value = useMemo<AuthContextType>(() => ({
        status,
        isAuthenticated: status === 'loading' ? null : status === 'authenticated',
        user,
        login,
        logout,
        refreshAuth,
        setUser,
    }), [status, user, login, logout, refreshAuth, setUser]);

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error("useAuth must be used within an AuthProvider");
    }
    return context;
}
