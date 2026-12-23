// src/features/notifications/NotificationBell.tsx
//
// Центр уведомлений ученика: колокольчик с числом непрочитанных и список.
// Загружается при входе и при открытии списка (без постоянного опроса).
// Параметры уведомлений — данные сервера, выводятся только как текст.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { fetchNotifications, markAllNotificationsRead, markNotificationRead, type StudentNotification } from '../../api/platformApi';

const KNOWN = new Set(['assignment_new', 'assignment_due', 'review_result', 'feedback_reply', 'system', 'recommendation']);
// Ссылки — только внутренние пути приложения.
const safeLink = (link: string | null) => (link && /^\/[A-Za-z0-9/_-]*$/.test(link) ? link : null);

export default function NotificationBell() {
    const { t, i18n } = useTranslation('studentPlatform');
    const [open, setOpen] = useState(false);
    const [data, setData] = useState<{ unread: number; items: StudentNotification[] } | null>(null);
    const [failed, setFailed] = useState(false);
    const wrapRef = useRef<HTMLDivElement>(null);

    const load = useCallback(() => {
        fetchNotifications().then((d) => { setData(d); setFailed(false); }).catch(() => setFailed(true));
    }, []);
    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        if (!open) return;
        const onDoc = (e: MouseEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false); };
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', onDoc);
        window.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDoc); window.removeEventListener('keydown', onKey); };
    }, [open]);

    const text = (n: StudentNotification) => {
        const kind = KNOWN.has(n.kind) ? n.kind : 'system';
        if (kind === 'feedback_reply' && n.params.status) {
            return t('notifications.feedback_status', { status: t(`notifications.status.${n.params.status}`, { defaultValue: String(n.params.status) }) });
        }
        return t(`notifications.kinds.${kind}` as 'notifications.kinds.system', { title: String(n.params.title ?? '') });
    };
    const markRead = (n: StudentNotification) => {
        if (n.read || !data) return;
        setData({ unread: Math.max(0, data.unread - 1), items: data.items.map((x) => (x.id === n.id ? { ...x, read: true } : x)) });
        markNotificationRead(n.id).catch(() => {});
    };
    const unread = data?.unread ?? 0;

    return (
        <div ref={wrapRef} className="relative">
            <button type="button" onClick={() => { setOpen(!open); if (!open) load(); }} data-testid="notifications-button"
                aria-label={unread ? t('notifications.labelUnread', { n: unread }) : t('notifications.label')} aria-expanded={open}
                className="relative rounded-xl p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-300 dark:hover:bg-gray-800">
                <Bell className="h-5 w-5" aria-hidden="true" />
                {unread > 0 && (
                    <span className="absolute right-0 top-0 min-w-[1.1rem] rounded-full bg-cardinal px-1 text-center text-[0.65rem] font-bold leading-[1.1rem] text-white" data-testid="notifications-badge">
                        {unread > 99 ? '99+' : unread}
                    </span>
                )}
            </button>
            {open && (
                <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border-2 border-gray-100 bg-white p-2 shadow-xl dark:border-gray-700 dark:bg-gray-900"
                    data-testid="notifications-panel">
                    <div className="flex items-center justify-between px-2 py-1">
                        <span className="text-sm font-extrabold text-gray-800 dark:text-gray-100">{t('notifications.title')}</span>
                        {unread > 0 && (
                            <button type="button" className="text-xs font-bold text-brand hover:underline"
                                onClick={() => { markAllNotificationsRead().then(load).catch(() => {}); }}>
                                {t('notifications.readAll')}
                            </button>
                        )}
                    </div>
                    {failed ? <p className="px-2 py-3 text-sm text-gray-500">{t('notifications.error')}</p>
                        : !data?.items.length ? <p className="px-2 py-3 text-sm text-gray-500 dark:text-gray-400">{t('notifications.empty')}</p> : (
                            <ul className="max-h-96 space-y-1 overflow-y-auto">
                                {data.items.map((n) => {
                                    const link = safeLink(n.link);
                                    const body = (
                                        <>
                                            <span className="block">{text(n)}</span>
                                            {typeof n.params.text === 'string' && <span className="mt-0.5 block whitespace-pre-line text-gray-600 dark:text-gray-300">{n.params.text}</span>}
                                            <span className="mt-0.5 block text-xs text-gray-400">
                                                {new Date(n.created_at.endsWith('Z') ? n.created_at : `${n.created_at}Z`).toLocaleString(i18n.language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                            </span>
                                        </>
                                    );
                                    const cls = `block w-full rounded-xl px-2 py-2 text-left text-sm ${n.read ? 'text-gray-500 dark:text-gray-400' : 'bg-brand/5 font-semibold text-gray-800 dark:bg-brand/10 dark:text-gray-100'}`;
                                    return (
                                        <li key={n.id} data-testid="notification-item">
                                            {link ? <Link to={link} className={cls} onClick={() => { markRead(n); setOpen(false); }}>{body}</Link>
                                                : <button type="button" className={cls} onClick={() => markRead(n)}>{body}</button>}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                </div>
            )}
        </div>
    );
}
