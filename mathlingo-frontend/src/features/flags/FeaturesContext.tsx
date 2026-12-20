// src/features/flags/FeaturesContext.tsx
//
// Флаги функций для интерфейса ученика (docs/FEATURE_FLAGS.md). Только для
// отображения: доступ проверяет сервер (require_feature / is_enabled). Значения —
// из GET /api/features (уже с учётом адресного включения для этого ученика).
//
// Когда перечитываются: при входе и смене аккаунта, при возврате на вкладку (не
// чаще раза в REFRESH_MIN_MS — серверный кэш флагов живёт 10 с) и сразу, если
// сервер ответил feature_disabled. Пока ответа нет или запрос не удался —
// используются значения по умолчанию из реестра на сервере (FALLBACK), а не
// «всё выключено»: сбой сети не должен прятать разделы.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api/studentApi';
import { FEATURE_DISABLED_EVENT } from '../../api/events';
import { useAuth } from '../../context/AuthContext';
import { FALLBACK, type FeatureKey } from './featureKeys';

export { FALLBACK, type FeatureKey };

const REFRESH_MIN_MS = 10_000;

interface FeaturesValue { isOn: (key: FeatureKey) => boolean; loaded: boolean; refresh: () => void }
const Ctx = createContext<FeaturesValue>({ isOn: (k) => FALLBACK[k], loaded: false, refresh: () => {} });

export function FeaturesProvider({ children }: { children: ReactNode }) {
    const { status, user } = useAuth();
    const userId = status === 'authenticated' ? user?.id ?? null : null;
    const [flags, setFlags] = useState<Partial<Record<FeatureKey, boolean>> | null>(null);
    const lastFetch = useRef(0);
    const seq = useRef(0);

    const refresh = useCallback(() => {
        if (userId === null) return;
        lastFetch.current = Date.now();
        const my = ++seq.current;
        api.get('/api/features')
            .then((r) => { if (my === seq.current && r.data && typeof r.data === 'object') setFlags(r.data); })
            .catch(() => { /* остаёмся на прежних значениях / значениях по умолчанию */ });
    }, [userId]);

    // Вход, выход, смена аккаунта: флаги прошлого аккаунта не переживают смену.
    useEffect(() => {
        seq.current++;
        setFlags(null);
        refresh();
    }, [refresh]);

    useEffect(() => {
        if (userId === null) return;
        const onFocus = () => { if (Date.now() - lastFetch.current >= REFRESH_MIN_MS) refresh(); };
        const onDisabled = () => refresh();
        const onVisible = () => { if (document.visibilityState === 'visible') onFocus(); };
        window.addEventListener('focus', onFocus);
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener(FEATURE_DISABLED_EVENT, onDisabled);
        return () => {
            window.removeEventListener('focus', onFocus);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener(FEATURE_DISABLED_EVENT, onDisabled);
        };
    }, [userId, refresh]);

    const value = useMemo<FeaturesValue>(() => ({
        isOn: (k) => (flags && typeof flags[k] === 'boolean' ? flags[k]! : FALLBACK[k]),
        loaded: flags !== null,
        refresh,
    }), [flags, refresh]);
    return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useFeatures = () => useContext(Ctx);
