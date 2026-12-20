// src/appearance/AppearanceProvider.tsx — единственный источник правды об
// оформлении (docs/APPEARANCE.md). Повторяет порядок LocaleProvider:
//  - гость: выбор хранится только на устройстве (GUEST_KEY);
//  - ученик: настройки аккаунта (GET /api/me → appearance) применяются после
//    входа и при смене аккаунта; изменения уходят в PUT /api/me/appearance;
//    если в аккаунте ничего нет, а гость на этом устройстве явно выбирал —
//    выбор гостя переносится в аккаунт;
//  - сотрудник: пока открыта админка, действуют его настройки (PUT /admin/me/appearance);
//  - выход: активными снова становятся настройки гостя — чужие не остаются.
// Настройки аккаунта никогда не пишутся в ключ гостя.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/studentApi';
import { AppearanceContext, type AppearanceScope } from './context';
import { applyAppearance, DARK_QUERY, isGamePath, resolvedScheme, systemDark } from './apply';
import { DEFAULT_APPEARANCE, normalize, sameAppearance, type Appearance } from './registry';
import { GUEST_KEY, readActive, readGuest, readOwner, writeActive, writeGuest } from './storage';

const guestChoseExplicitly = () => { try { return localStorage.getItem(GUEST_KEY) !== null; } catch { return false; } };

export function AppearanceProvider({ children }: { children: React.ReactNode }) {
    const { status, user, setUser } = useAuth();
    const [appearance, setState] = useState<Appearance>(() => readActive());
    const [osDark, setOsDark] = useState(systemDark);
    const [scope, setScope] = useState<AppearanceScope>('guest');
    const staffRef = useRef<number | null>(null);
    // Сохранение сотрудника передаёт админка: adminApi не попадает в основной чанк.
    const staffSaveRef = useRef<((a: Appearance) => Promise<unknown>) | null>(null);
    const reconciledRef = useRef<number | null>(null);
    const queue = useRef<Promise<unknown>>(Promise.resolve());
    const userRef = useRef(user);
    useEffect(() => { userRef.current = user; }, [user]);
    const currentRef = useRef(appearance);
    useEffect(() => { currentRef.current = appearance; }, [appearance]);

    // Игровой экран: стили не накладывают прозрачность и размытие на игру.
    const { pathname } = useLocation();
    useEffect(() => {
        document.documentElement.toggleAttribute('data-game', isGamePath(pathname));
    }, [pathname]);

    // Применение — синхронно с состоянием; системная схема отслеживается вживую.
    useEffect(() => { applyAppearance(appearance, document.documentElement, osDark); }, [appearance, osDark]);
    useEffect(() => {
        if (typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia(DARK_QUERY);
        const on = () => setOsDark(mq.matches);
        mq.addEventListener?.('change', on);
        return () => mq.removeEventListener?.('change', on);
    }, []);

    const show = useCallback((next: Appearance, owner: string) => {
        currentRef.current = next;
        setState((prev) => (sameAppearance(prev, next) ? prev : next));
        writeActive(next, owner);
    }, []);
    const ownerOf = useCallback((): string => (staffRef.current !== null
        || (userRef.current && status === 'authenticated') ? 'account' : 'guest'), [status]);

    const persist = useCallback((next: Appearance, where: AppearanceScope) => {
        const send = where === 'student' ? () => api.put('/api/me/appearance', next)
            : where === 'staff' ? () => staffSaveRef.current?.(next) : null;
        if (!send) { writeGuest(next); return; }
        // По очереди: при быстром переключении на сервере остаётся последний выбор.
        queue.current = queue.current.catch(() => undefined).then(send).catch(() => {
            // не сохранилось в аккаунте — выбор действует на этом устройстве
        });
        if (where === 'student' && userRef.current) setUser({ ...userRef.current, appearance: next });
    }, [setUser]);

    // Ученик: сверка с аккаунтом при входе / смене аккаунта; выход — настройки гостя.
    useEffect(() => {
        if (staffRef.current !== null) return;  // в админке действуют настройки сотрудника
        if (status === 'authenticated' && user) {
            setScope('student');
            if (reconciledRef.current === user.id) return;
            reconciledRef.current = user.id;
            const owner = 'account';
            if (user.appearance) { show(normalize(user.appearance), owner); return; }
            // Выбор гостя на этом устройстве переносится в пустой аккаунт, кроме
            // экспериментального стиля: на общем (школьном) устройстве он мог
            // остаться от другого человека, а сами стили включаются только явно.
            const guest = readGuest();
            const carried = guestChoseExplicitly() ? { ...guest, style: 'classic' as const } : guest;
            show(carried, owner);
            if (guestChoseExplicitly()) persist(carried, 'student');
            return;
        }
        if (status === 'unauthenticated') {
            setScope('guest');
            // После выхода (и после перезагрузки страницы выхода) в активном ключе
            // могут остаться настройки аккаунта — возвращаем гостевые.
            if (reconciledRef.current !== null || readOwner() !== 'guest') { reconciledRef.current = null; show(readGuest(), 'guest'); }
        }
    }, [status, user, show, persist]);

    const setAppearance = useCallback((patch: Partial<Appearance>) => {
        const next = normalize({ ...currentRef.current, ...patch });
        show(next, ownerOf());
        persist(next, staffRef.current !== null ? 'staff' : scope);
    }, [persist, scope, show, ownerOf]);

    const reset = useCallback(() => setAppearance({ ...DEFAULT_APPEARANCE }), [setAppearance]);

    const enterStaff = useCallback((adminId: number, saved: unknown, save: (a: Appearance) => Promise<unknown>) => {
        staffRef.current = adminId;
        staffSaveRef.current = save;
        setScope('staff');
        // Нет сохранённых настроек сотрудника — остаётся то, что видно сейчас.
        show(saved ? normalize(saved) : currentRef.current, 'account');
    }, [show]);

    const leaveStaff = useCallback(() => {
        staffRef.current = null;
        staffSaveRef.current = null;
        reconciledRef.current = null;  // пересверить с учеником или гостем
        const u = userRef.current;
        if (status === 'authenticated' && u) {
            setScope('student');
            reconciledRef.current = u.id;
            show(u.appearance ? normalize(u.appearance) : readGuest(), 'account');
        } else {
            setScope('guest');
            show(readGuest(), 'guest');
        }
    }, [show, status]);

    const value = useMemo(() => ({
        appearance, resolved: resolvedScheme(appearance, osDark), scope, setAppearance, reset, enterStaff, leaveStaff,
    }), [appearance, osDark, scope, setAppearance, reset, enterStaff, leaveStaff]);
    return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}
