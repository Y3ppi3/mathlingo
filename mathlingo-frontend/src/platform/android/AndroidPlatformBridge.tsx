// src/platform/android/AndroidPlatformBridge.tsx
//
// Связка общего фронтенда с Android-оболочкой (Tauri 2). Подключается только
// в сборке Android-клиента (src/platform, main.tsx): в веб-бандл не попадает.
//
//  • кнопка «Назад» — backNavigation.ts (модальное окно, корень, упражнение);
//  • внешние https-ссылки — в системном браузере (opener, scope https://*),
//    остальные схемы не открываются;
//  • сеть — плашка «нет сети / сервер недоступен» с повтором; при появлении
//    сети сессия перепроверяется;
//  • возврат из фона — перепроверка сессии (истекла, вышли на другом
//    устройстве), на время фона CSS-анимации на паузе (html.app-hidden).
//
// Слушатели регистрируются по одному разу и снимаются при размонтировании:
// повторный показ приложения не множит их.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import { exit, onBackButtonPress } from '@tauri-apps/api/app';
import { openUrl } from '@tauri-apps/plugin-opener';
import { api } from '../../api/studentApi';
import { useAuth } from '../../context/AuthContext';
import { CONFIRM_MS, decideBack } from './backNavigation';

type Net = 'ok' | 'offline' | 'unreachable';

/** После такого времени в фоне сессия перепроверяется при возврате, мс. */
const RESUME_REVALIDATE_MS = 30_000;

/** Открытое модальное окно: полноэкранная подложка поверх контента (z ≥ 40). */
function findOverlay(): HTMLElement | null {
    for (const el of document.querySelectorAll<HTMLElement>('.fixed.inset-0')) {
        if (el.closest('[data-testid="mascot-journey"], [data-platform-ui]')) continue;
        if (!el.getClientRects().length) continue;
        if (Number(getComputedStyle(el).zIndex) >= 40) return el;
    }
    return null;
}

export default function AndroidPlatformBridge() {
    const navigate = useNavigate();
    const location = useLocation();
    const { status, refreshAuth } = useAuth();
    const { t } = useTranslation('common');
    const [net, setNet] = useState<Net>(() => (navigator.onLine ? 'ok' : 'offline'));
    const [notice, setNotice] = useState<string | null>(null);

    // Обработчики живут дольше рендера — актуальные значения через ref.
    const live = useRef({ path: location.pathname, status, refreshAuth, navigate, t });
    live.current = { path: location.pathname, status, refreshAuth, navigate, t };

    useEffect(() => {
        document.documentElement.classList.add('platform-android');
        return () => document.documentElement.classList.remove('platform-android');
    }, []);

    // ---- «Назад» ----------------------------------------------------------
    const armed = useRef<{ reason: 'exit' | 'leave'; until: number } | null>(null);
    const triedOverlay = useRef<HTMLElement | null>(null);
    const noticeTimer = useRef<number | undefined>(undefined);
    const showNotice = useCallback((text: string) => {
        setNotice(text);
        window.clearTimeout(noticeTimer.current);
        noticeTimer.current = window.setTimeout(() => setNotice(null), CONFIRM_MS);
    }, []);

    useEffect(() => {
        let cancelled = false;
        let unregister: (() => Promise<void>) | null = null;
        onBackButtonPress(({ canGoBack }) => {
            const { path, status: auth, navigate: go, t: tr } = live.current;
            const overlay = findOverlay();
            // Окно, которое уже пытались закрыть и которое не закрывается по
            // Escape, не держит пользователя: следующее нажатие уводит с экрана.
            const overlayOpen = !!overlay && overlay !== triedOverlay.current;
            const now = Date.now();
            const pending = armed.current && armed.current.until > now ? armed.current.reason : null;
            const action = decideBack({ path, canGoBack, overlayOpen, authenticated: auth === 'authenticated', armed: pending });
            if (action.kind !== 'arm') armed.current = null;
            switch (action.kind) {
                case 'close-overlay':
                    triedOverlay.current = overlay;
                    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                    return;
                case 'arm':
                    armed.current = { reason: action.reason, until: now + CONFIRM_MS };
                    showNotice(tr(action.reason === 'exit' ? 'nativeApp.backAgainToExit' : 'nativeApp.backAgainToLeave'));
                    return;
                case 'exit':
                    void exit(0);
                    return;
                case 'history-back':
                    triedOverlay.current = null;
                    window.history.back();
                    return;
                case 'navigate':
                    triedOverlay.current = null;
                    go(action.to, { replace: true });
                    return;
            }
        }).then((listener) => {
            if (cancelled) void listener.unregister();
            else unregister = () => listener.unregister();
        }).catch(() => { /* не Android-оболочка (тесты, браузер) */ });
        return () => {
            cancelled = true;
            void unregister?.();
            window.clearTimeout(noticeTimer.current);
        };
    }, [showNotice]);

    // ---- Внешние ссылки ---------------------------------------------------
    useEffect(() => {
        const onClick = (event: MouseEvent) => {
            if (event.defaultPrevented || event.button !== 0) return;
            const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
            if (!anchor) return;
            let url: URL;
            try { url = new URL(anchor.href, window.location.href); } catch { return; }
            if (url.origin === window.location.origin) return; // своя страница — роутер
            event.preventDefault();
            // Только https и только в системном браузере: чужие страницы не
            // открываются внутри приложения и не получают доступа к нему.
            if (url.protocol === 'https:') void openUrl(url.href).catch(() => {});
        };
        document.addEventListener('click', onClick, true);
        return () => document.removeEventListener('click', onClick, true);
    }, []);

    // ---- Сеть -------------------------------------------------------------
    useEffect(() => {
        const id = api.interceptors.response.use(
            (response) => { setNet('ok'); return response; },
            (error: unknown) => {
                if (axios.isAxiosError(error) && !error.response && !axios.isCancel(error)) {
                    setNet(navigator.onLine ? 'unreachable' : 'offline');
                } else if (axios.isAxiosError(error) && error.response) {
                    setNet('ok');
                }
                return Promise.reject(error);
            },
        );
        const onOnline = () => { setNet('ok'); void live.current.refreshAuth(); };
        const onOffline = () => setNet('offline');
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);
        return () => {
            api.interceptors.response.eject(id);
            window.removeEventListener('online', onOnline);
            window.removeEventListener('offline', onOffline);
        };
    }, []);

    // ---- Фон и возврат ----------------------------------------------------
    useEffect(() => {
        let hiddenAt = 0;
        const onVisibility = () => {
            const root = document.documentElement;
            if (document.hidden) {
                hiddenAt = Date.now();
                root.classList.add('app-hidden');
                return;
            }
            root.classList.remove('app-hidden');
            if (hiddenAt && Date.now() - hiddenAt >= RESUME_REVALIDATE_MS && live.current.status !== 'loading') {
                void live.current.refreshAuth();
            }
            hiddenAt = 0;
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, []);

    const retry = () => { void refreshAuth(); };

    return (
        <div data-platform-ui>
            {net !== 'ok' && (
                <div
                    role="status"
                    className="fixed inset-x-0 bottom-0 z-[10000] flex items-center gap-3 bg-gray-900/95 px-4 py-3 text-sm text-white shadow-lg dark:bg-slate-100/95 dark:text-gray-900"
                >
                    <span className="flex-1">{t(net === 'offline' ? 'nativeApp.offline' : 'nativeApp.unreachable')}</span>
                    {net === 'unreachable' && (
                        <button
                            type="button"
                            onClick={retry}
                            className="min-h-[44px] rounded-xl bg-white/15 px-4 font-bold dark:bg-gray-900/10"
                        >
                            {t('tryAgain')}
                        </button>
                    )}
                </div>
            )}
            {notice && (
                <div
                    role="status"
                    className="pointer-events-none fixed inset-x-0 bottom-20 z-[10001] flex justify-center px-6"
                >
                    <span className="rounded-full bg-gray-900/90 px-4 py-2 text-center text-sm text-white shadow-lg dark:bg-slate-100/90 dark:text-gray-900">
                        {notice}
                    </span>
                </div>
            )}
        </div>
    );
}
