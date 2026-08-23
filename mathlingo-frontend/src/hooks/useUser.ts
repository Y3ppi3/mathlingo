// src/hooks/useUser.ts
import { useState, useEffect, useCallback, useRef } from 'react';
import axios, { AxiosError } from 'axios';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/studentApi';
// Импортируем функции из исправленного LocalUserStorage
import {
    getLocalUserData,
    updateLocalUserData,
    USER_EVENTS
} from '../utils/LocalUserStorage';

interface User {
    id: number;
    username: string;
    email: string;
    avatarId?: number;
    // Учебный уровень (User.LEVELS на бэкенде). GET /api/me отдавал его и
    // раньше — в типе просто не было, поэтому страницы его не показывали.
    level?: 'school' | 'student' | 'advanced';
}

// Вспомогательная функция для повторных попыток запроса — обёртка над
// общим axios-инстансом api/studentApi.ts (а не raw fetch), т.к. только у
// него есть перехватчик, читающий X-CSRF-Token из ответа GET /api/me.
// Backend перевыпускает этот токен на КАЖДЫЙ такой запрос — raw fetch
// отсюда молча "протухал" токен, закешированный где-то ещё в приложении
// (submitGameAttempt получал 403 "Недействительный CSRF-токен" именно
// из-за этого — see commit history).
const requestWithRetry = async <T,>(fn: () => Promise<T>, maxRetries = 3): Promise<T> => {
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            return await fn();
        } catch (err) {
            if (axios.isCancel(err) || (err instanceof Error && err.name === 'AbortError')) throw err;
            console.warn(`Попытка ${attempt}/${maxRetries} не удалась:`, err);
            lastError = err;

            if (attempt < maxRetries) {
                // Экспоненциальная задержка между попытками
                const delayMs = 1000 * Math.pow(2, attempt - 1);
                await new Promise(resolve => setTimeout(resolve, delayMs));
            }
        }
    }

    throw lastError || new Error('Все попытки запроса не удались');
};

// Общий «летящий» запрос /api/me на всё приложение.
//
// Хук вызывают сразу несколько компонентов одной страницы (навбар, сам
// экран, карточка профиля), и до этого каждый заводил свой запрос: на
// /dashboard уходило четыре GET /api/me, на /profile — три. Ответ у них
// одинаковый, а серверу каждый стоит проверки токена, выборки пользователя и
// перевыпуска CSRF-токена в Redis.
//
// Кешируем только НА ВРЕМЯ ПОЛЁТА, без TTL: /api/me заодно перевыпускает
// CSRF-токен, и держать ответ дольше запроса означало бы тихо ломать
// мутирующие вызовы. Как только запрос завершился, следующий вызов снова
// пойдёт на сервер.
let inFlightMe: Promise<unknown> | null = null;

const fetchMeShared = (): Promise<unknown> => {
    if (!inFlightMe) {
        inFlightMe = requestWithRetry(() => api.get('/api/me'))
            .then((response) => (response as { data: unknown }).data)
            .finally(() => { inFlightMe = null; });
    }
    return inFlightMe;
};

export function useUser() {
    const { isAuthenticated } = useAuth();
    const [user, setUser] = useState<User | null>(getLocalUserData()); // Инициализируем сразу из хранилища
    const [loading, setLoading] = useState<boolean>(false);  // Начинаем с false если уже есть данные
    const [error, setError] = useState<string | null>(null);
    const [forceUpdate, setForceUpdate] = useState<number>(0);

    // Используем ref для отслеживания активных запросов
    const activeRequestRef = useRef<AbortController | null>(null);
    const isMountedRef = useRef<boolean>(true);

    // Функция получения данных пользователя
    const fetchUser = useCallback(async () => {
        if (!isAuthenticated) {
            setUser(null);
            setLoading(false);
            return null;
        }

        // Отменяем предыдущий запрос, если он есть
        if (activeRequestRef.current) {
            activeRequestRef.current.abort();
            activeRequestRef.current = null;
        }

        try {
            setLoading(true);

            // Сначала проверяем localStorage
            const localUserData = getLocalUserData();
            if (localUserData) {
                console.log('✅ Данные пользователя загружены из localStorage:', localUserData);
                setUser(localUserData);
                setError(null);
                setLoading(false);
                return localUserData;
            }

            try {
                // Через общий axios-инстанс api (не raw fetch) — см. комментарий
                // к requestWithRetry выше. Запрос общий на все копии хука
                // (fetchMeShared), поэтому своего AbortController здесь нет:
                // размонтирование одного компонента не должно обрывать
                // загрузку у остальных. Результат ненужного потребителя
                // отсекается проверкой isMountedRef ниже.
                const userData = await fetchMeShared() as User;

                // Проверяем, что компонент все еще смонтирован
                if (!isMountedRef.current) return null;

                console.log('✅ Получены данные пользователя от сервера:', userData);

                // Сохраняем полученные данные через updateLocalUserData
                updateLocalUserData(userData);
                setUser(userData);
                setError(null);
                return userData;
            } catch (err) {
                // Если запрос был отменен, не обрабатываем ошибку
                if ((err as Error)?.name === 'AbortError' || axios.isCancel(err)) {
                    console.log('Запрос был отменен');
                    return null;
                }

                console.error('❌ Ошибка API:', err);

                if (!isMountedRef.current) return null;

                // Здесь в режиме разработки подставлялся выдуманный
                // «Тестовый пользователь» с id=1: сбой /api/me выглядел как
                // успешный вход, и любая поломка авторизации пряталась до
                // самого продакшна. В сборку он не попадал (Vite вырезал ветку
                // по NODE_ENV), но в деве врал — поэтому убран.
                setUser(null);
                setError('Не удалось загрузить данные пользователя');
                return null;
            }
        } finally {
            if (isMountedRef.current) {
                setLoading(false);
            }
            activeRequestRef.current = null;
        }
    }, [isAuthenticated, forceUpdate]);

    // Функция обновления данных пользователя с дебаунсом
    const updateDebounceTimer = useRef<NodeJS.Timeout | null>(null);

    const updateUserProfile = useCallback(async (data: {username?: string, avatarId?: number | null}) => {
        if (!user) {
            throw new Error("Пользователь не авторизован");
        }

        // Отменяем предыдущий таймер, если он есть
        if (updateDebounceTimer.current) {
            clearTimeout(updateDebounceTimer.current);
            updateDebounceTimer.current = null;
        }

        return new Promise((resolve, reject) => {
            // Устанавливаем небольшую задержку перед отправкой (дебаунс)
            updateDebounceTimer.current = setTimeout(async () => {
                // Отменяем предыдущий запрос, если он есть
                if (activeRequestRef.current) {
                    activeRequestRef.current.abort();
                }

                const controller = new AbortController();
                activeRequestRef.current = controller;

                try {
                    console.log("📝 Отправка обновления профиля:", data);

                    // Через общий axios-инстанс api (не raw fetch) — это PUT,
                    // ему нужен X-CSRF-Token, который raw fetch никогда не
                    // проставлял (см. requestWithRetry выше).
                    const response = await requestWithRetry(() => api.put('/api/me/update', data, { signal: controller.signal }));

                    if (!isMountedRef.current) {
                        resolve({ success: false, canceled: true });
                        return;
                    }

                    // Получаем обновленные данные из ответа
                    const updatedUserData = response.data;
                    console.log('✅ Получены обновленные данные:', updatedUserData);

                    // Обновляем данные через updateLocalUserData
                    updateLocalUserData(updatedUserData);

                    // Обновляем состояние компонента
                    setUser(updatedUserData);

                    // Принудительно запускаем обновление компонентов
                    setForceUpdate(prev => prev + 1);

                    resolve({ success: true, data: updatedUserData });
                } catch (err) {
                    if ((err as Error)?.name === 'AbortError' || axios.isCancel(err)) {
                        console.log('Запрос был отменен');
                        resolve({ success: false, canceled: true });
                        return;
                    }

                    console.error("❌ Ошибка при обновлении профиля:", err);
                    const axiosErr = err as AxiosError<{ detail?: string }>;
                    const message = axiosErr.response?.data?.detail
                        || axiosErr.message
                        || "Не удалось обновить профиль";
                    reject(new Error(message));
                } finally {
                    activeRequestRef.current = null;
                    updateDebounceTimer.current = null;
                }
            }, 300); // 300мс дебаунс
        });
    }, [user]);

    // Слушаем события обновления данных пользователя
    useEffect(() => {
        const handleUserDataUpdate = (event: Event) => {
            const customEvent = event as CustomEvent<User>;
            setUser(customEvent.detail);
        };

        window.addEventListener(USER_EVENTS.DATA_UPDATED, handleUserDataUpdate);

        return () => {
            window.removeEventListener(USER_EVENTS.DATA_UPDATED, handleUserDataUpdate);
        };
    }, []);

    // Загружаем данные при монтировании
    useEffect(() => {
        isMountedRef.current = true;

        // Если у нас нет данных пользователя и пользователь авторизован, загружаем их
        if (!user && isAuthenticated) {
            fetchUser();
        }

        return () => {
            isMountedRef.current = false;

            // Отменяем активные запросы при размонтировании
            if (activeRequestRef.current) {
                activeRequestRef.current.abort();
                activeRequestRef.current = null;
            }

            // Очищаем таймер дебаунса
            if (updateDebounceTimer.current) {
                clearTimeout(updateDebounceTimer.current);
                updateDebounceTimer.current = null;
            }
        };
    }, [fetchUser, isAuthenticated, user]);

    // Доступный извне метод для принудительного обновления данных
    const refreshUserData = useCallback(async () => {
        const userData = await fetchUser();
        if (userData) {
            setForceUpdate(prev => prev + 1);
        }
        return userData;
    }, [fetchUser]);

    return {
        user,
        loading,
        error,
        getAvatarUrl: (avatarId?: number) => avatarId ? `/avatars/${avatarId}.png` : undefined,
        updateUserProfile,
        refreshUserData
    };
}