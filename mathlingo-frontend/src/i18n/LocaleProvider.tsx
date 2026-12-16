// src/i18n/LocaleProvider.tsx
//
// Выбор и синхронизация языка интерфейса (INTERNATIONALIZATION.md).
//
// Приоритет: явный выбор → язык аккаунта → язык, сохранённый на устройстве →
// язык браузера → русский (см. resolveLocale).
//
//  - Гость: выбор сохраняется только на устройстве (localStorage, ключ
//    mathlingo.locale — не персональные данные).
//  - Вошедший пользователь: язык из GET /api/me применяется после входа и
//    при восстановлении сессии; явный выбор отправляется в PUT /api/me/locale
//    (меняет только язык). Запросы идут строго по очереди, поэтому при
//    быстром переключении на сервере остаётся последний выбор.
//  - Явный выбор, сделанный гостем до входа, побеждает язык аккаунта и
//    записывается в него.
//  - Смена языка не трогает маршрут, сессию и состояние страниц: меняются
//    только тексты (i18next) и атрибут <html lang>.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/studentApi';
import { changeLocale } from './config';
import i18n from './config';
import { isLocale, readStoredLocale, writeStoredLocale, type Locale } from './locales';
import { LocaleContext } from './localeContext';

export function LocaleProvider({ children }: { children: React.ReactNode }) {
    const { status, user, setUser } = useAuth();
    const [locale, setLocaleState] = useState<Locale>(() => (isLocale(i18n.language) ? i18n.language : 'ru'));

    // Явный выбор, ещё не сверенный с аккаунтом (сделан гостем до входа).
    const pendingExplicitRef = useRef<Locale | null>(null);
    // Последний выбор, отправленный на сервер, и очередь запросов.
    const queueRef = useRef<Promise<unknown>>(Promise.resolve());
    const inFlightRef = useRef(0);
    // Меняется, когда очередь запросов опустела: сверка, отложенная из-за
    // запроса в пути, должна выполниться после него.
    const [queueIdle, setQueueIdle] = useState(0);
    // Аккаунт, с которым язык уже сверен (смена аккаунта — сверяем заново).
    const reconciledUserRef = useRef<number | null>(null);
    const userRef = useRef(user);
    useEffect(() => { userRef.current = user; }, [user]);

    const apply = useCallback((next: Locale) => {
        setLocaleState(next);
        writeStoredLocale(next);
        void changeLocale(next).catch(() => {
            // Чанк перевода не загрузился (сеть) — остаёмся на прежних текстах.
        });
    }, []);

    const pushToAccount = useCallback((next: Locale) => {
        inFlightRef.current += 1;
        queueRef.current = queueRef.current
            .catch(() => undefined)
            .then(() => api.put('/api/me/locale', { locale: next }))
            .catch(() => {
                // Не сохранилось в аккаунте — выбор всё равно действует на
                // устройстве; повтор при следующем явном выборе.
            })
            .finally(() => {
                inFlightRef.current -= 1;
                if (inFlightRef.current === 0) setQueueIdle((n) => n + 1);
            });
        const current = userRef.current;
        if (current) setUser({ ...current, locale: next });
    }, [setUser]);

    const setLocale = useCallback((next: Locale) => {
        apply(next);
        if (status === 'authenticated' && userRef.current) {
            pushToAccount(next);
        } else {
            pendingExplicitRef.current = next;
        }
    }, [apply, pushToAccount, status]);

    // Сверка с аккаунтом после входа / восстановления сессии / смены аккаунта.
    useEffect(() => {
        if (status !== 'authenticated' || !user) {
            if (status === 'unauthenticated') reconciledUserRef.current = null;
            return;
        }
        if (reconciledUserRef.current === user.id) return;
        // Пока наш PUT в пути, ответ /api/me может нести старый язык — не
        // откатываемся на него.
        if (inFlightRef.current > 0) return;
        reconciledUserRef.current = user.id;

        const explicit = pendingExplicitRef.current;
        pendingExplicitRef.current = null;
        if (explicit) {
            if (explicit !== user.locale) pushToAccount(explicit);
            return;
        }
        if (isLocale(user.locale)) {
            if (user.locale !== locale) apply(user.locale);
            return;
        }
        // В аккаунте язык ещё не выбран, а на устройстве выбор есть (гость
        // выбрал язык, затем страница перезагрузилась при входе) — сохраняем
        // его в аккаунт, чтобы он действовал и на других устройствах.
        const stored = readStoredLocale();
        if (stored) pushToAccount(stored);
    }, [status, user, locale, apply, pushToAccount, queueIdle]);

    // Другие компоненты/вкладки могли сменить язык i18next напрямую.
    useEffect(() => {
        const onChange = (lng: string) => { if (isLocale(lng)) setLocaleState(lng); };
        i18n.on('languageChanged', onChange);
        return () => { i18n.off('languageChanged', onChange); };
    }, []);

    const value = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);
    return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}
