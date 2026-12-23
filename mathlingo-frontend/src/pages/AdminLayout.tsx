// src/pages/AdminLayout.tsx
//
// Каркас админки (docs/ADMIN_PANEL.md, «Информационная архитектура»):
// разделы сгруппированы по задачам — обучение (ученики, группы, назначения),
// контент (игры, учебные карты, сценарии, предметы), аналитика,
// администрирование. На узком экране боковое меню прячется за кнопкой и
// не перекрывает таблицы (раньше фиксированные 224px съедали пол-экрана).
import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
    BarChart3, BookOpen, ClipboardList, Compass, Gamepad2, GraduationCap, LayoutDashboard, LogOut, Map as MapIcon,
    Activity, KeyRound, Landmark, ListChecks, Menu, MessageSquareWarning, ScrollText, ShieldCheck, Sparkles, ToggleRight, TrendingUp, UserCog, Users,
    Palette, UsersRound, Wallet, Workflow, X,
} from 'lucide-react';
import { adminLogout, getAdminRole, AdminRole } from '../utils/auth';
import { fetchTutorQueueCounts, TUTOR_QUEUE_CHANGED } from '../api/adminApi';
import ThemeToggle from '../components/ui/ThemeToggle';
import ReauthDialog from '../features/adminAuth/ReauthDialog';
import { useStaffAppearance } from '../appearance/useStaffAppearance';
import { Modal } from '../components/admin/learning/ui';

const AppearanceSettings = lazy(() => import('../appearance/AppearanceSettings'));

type NavKey =
    | 'overview' | 'students' | 'groups' | 'assignments' | 'catalog' | 'maps' | 'scenarios' | 'content'
    | 'adventure' | 'ai' | 'quality' | 'engagement' | 'accounts' | 'tutors' | 'staff' | 'audit'
    | 'feedback' | 'flags' | 'system' | 'security' | 'roles' | 'topics' | 'tariffs';

interface Zone {
    path: string;
    key: NavKey;
    icon: ComponentType<{ className?: string }>;
    roles: AdminRole[] | null; // null = доступно любой staff-роли
}

interface ZoneGroup { key: 'learning' | 'content' | 'analytics' | 'admin' | null; zones: Zone[] }

const NAV: ZoneGroup[] = [
    { key: null, zones: [{ path: 'overview', key: 'overview', icon: LayoutDashboard, roles: null }] },
    {
        key: 'learning', zones: [
            { path: 'students', key: 'students', icon: Users, roles: null },
            { path: 'groups', key: 'groups', icon: UsersRound, roles: null },
            { path: 'assignments', key: 'assignments', icon: ClipboardList, roles: null },
        ],
    },
    {
        key: 'content', zones: [
            { path: 'catalog', key: 'catalog', icon: Gamepad2, roles: null },
            { path: 'maps', key: 'maps', icon: MapIcon, roles: null },
            // teacher: может отмечать чек-лист/предпросматривать, но не публиковать — гейтится внутри панели.
            { path: 'game-scenarios', key: 'scenarios', icon: Workflow, roles: null },
            { path: 'content', key: 'content', icon: BookOpen, roles: null },
            { path: 'topics', key: 'topics', icon: ListChecks, roles: ['superadmin', 'content_manager'] },
            { path: 'games', key: 'adventure', icon: Compass, roles: ['superadmin', 'content_manager'] },
            { path: 'ai', key: 'ai', icon: Sparkles, roles: ['superadmin', 'content_manager'] },
        ],
    },
    {
        key: 'analytics', zones: [
            { path: 'quality', key: 'quality', icon: BarChart3, roles: null },
            { path: 'games-analytics', key: 'engagement', icon: TrendingUp, roles: null },
        ],
    },
    {
        key: 'admin', zones: [
            { path: 'accounts', key: 'accounts', icon: UserCog, roles: null },
            { path: 'roles', key: 'roles', icon: Landmark, roles: ['superadmin'] },
            { path: 'tariffs', key: 'tariffs', icon: Wallet, roles: ['superadmin'] },
            { path: 'tutors', key: 'tutors', icon: GraduationCap, roles: ['superadmin'] },
            { path: 'staff', key: 'staff', icon: ShieldCheck, roles: ['superadmin'] },
            { path: 'audit', key: 'audit', icon: ScrollText, roles: ['superadmin', 'content_manager'] },
            { path: 'feedback', key: 'feedback', icon: MessageSquareWarning, roles: ['superadmin', 'content_manager'] },
            { path: 'feature-flags', key: 'flags', icon: ToggleRight, roles: ['superadmin'] },
            { path: 'system', key: 'system', icon: Activity, roles: ['superadmin'] },
            { path: 'security', key: 'security', icon: KeyRound, roles: null },
        ],
    },
];

const AdminLayout = () => {
    const navigate = useNavigate();
    const { t } = useTranslation('adminLearning');
    const role = getAdminRole();
    useStaffAppearance();
    const [appearanceOpen, setAppearanceOpen] = useState(false);
    const groups = NAV
        .map((g) => ({ ...g, zones: g.zones.filter((z) => z.roles === null || (role && z.roles.includes(role))) }))
        .filter((g) => g.zones.length > 0);
    const [menuOpen, setMenuOpen] = useState(false);

    // Счётчик заявок на репетиторство в меню: без него очередь заметил бы
    // только тот, кто нарочно зашёл в раздел. Ошибку молча игнорируем —
    // бейдж не повод ломать админку (у не-superadmin запрос вернёт 403).
    // Пересчитываем при смене маршрута, а решение по заявке шлёт событие.
    const [pendingTutors, setPendingTutors] = useState(0);
    const showsTutors = groups.some((g) => g.zones.some((z) => z.path === 'tutors'));
    const { pathname } = useLocation();
    useEffect(() => {
        if (!showsTutors) return;
        const refresh = () => {
            fetchTutorQueueCounts()
                .then(c => setPendingTutors(c.pending))
                .catch(() => setPendingTutors(0));
        };
        refresh();
        window.addEventListener(TUTOR_QUEUE_CHANGED, refresh);
        return () => window.removeEventListener(TUTOR_QUEUE_CHANGED, refresh);
    }, [showsTutors, pathname]);

    // Переход по ссылке закрывает мобильное меню.
    useEffect(() => { setMenuOpen(false); }, [pathname]);

    const handleLogout = async () => {
        await adminLogout();
        navigate('/admin/login');
    };

    return (
        <div className="min-h-screen bg-gray-50 dark:bg-gray-900 transition-colors">
            <header className="fixed top-0 left-0 right-0 z-50 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 transition-colors">
                <div className="px-3 sm:px-4 h-14 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                        <button type="button" onClick={() => setMenuOpen((v) => !v)} aria-expanded={menuOpen} aria-controls="admin-nav"
                                aria-label={menuOpen ? t('nav.closeMenu') : t('nav.openMenu')}
                                style={{ padding: '0.375rem' }}
                                className="lg:hidden rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700">
                            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
                        </button>
                        <span className="text-sm font-extrabold text-gray-900 dark:text-white">MathLingo</span>
                        <span className="text-xs px-2 py-0.5 bg-brand/10 text-brand dark:text-brand-light rounded-full font-bold">Admin</span>
                        {role && (
                            <span className="hidden sm:inline text-xs px-1.5 py-0.5 bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 rounded font-medium">
                                {t(`role.${role}`)}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1">
                        <ThemeToggle isCompact />
                        <button type="button" onClick={() => setAppearanceOpen(true)} data-testid="admin-appearance-button"
                                aria-label={t('appearance.open', { ns: 'common' })} title={t('appearance.open', { ns: 'common' })}
                                className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-white">
                            <Palette className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            style={{ padding: '0.375rem 0.75rem' }}
                            onClick={handleLogout}
                            className="flex items-center gap-1.5 text-sm font-semibold text-gray-500 dark:text-gray-400 hover:text-cardinal hover:bg-cardinal/10 rounded-lg transition-colors"
                        >
                            <LogOut className="w-4 h-4" />
                            <span className="hidden sm:inline">{t('nav.logout')}</span>
                        </button>
                    </div>
                </div>
            </header>

            {menuOpen && <div className="fixed inset-0 top-14 z-30 bg-black/40 lg:hidden" onClick={() => setMenuOpen(false)} aria-hidden="true" />}

            <div className="pt-14 flex">
                <nav id="admin-nav" aria-label={t('nav.label')}
                     className={`fixed top-14 bottom-0 left-0 z-40 w-60 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 overflow-y-auto py-3 px-3 transition-transform lg:translate-x-0 ${menuOpen ? 'translate-x-0 shadow-xl' : '-translate-x-full'}`}>
                    {groups.map((g, gi) => (
                        <div key={g.key ?? gi} className={gi > 0 ? 'mt-4' : ''}>
                            {g.key && <p className="px-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">{t(`nav.group.${g.key}`)}</p>}
                            <div className="space-y-0.5">
                                {g.zones.map((zone) => {
                                    const Icon = zone.icon;
                                    return (
                                        <NavLink
                                            key={zone.path}
                                            to={`/admin/${zone.path}`}
                                            style={{ padding: '0.45rem 0.75rem' }}
                                            className={({ isActive }) =>
                                                `flex items-center gap-2.5 rounded-lg text-sm font-semibold transition-colors ${
                                                    isActive
                                                        ? 'bg-brand/10 text-brand dark:bg-brand/20 dark:text-brand-light'
                                                        : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700'
                                                }`
                                            }
                                        >
                                            <Icon className="w-4 h-4 flex-shrink-0" />
                                            <span className="flex-1">{t(`nav.${zone.key}`)}</span>
                                            {zone.path === 'tutors' && pendingTutors > 0 && (
                                                <span className="px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-bold">
                                                    {pendingTutors}
                                                </span>
                                            )}
                                        </NavLink>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </nav>

                <main className="flex-1 min-w-0 lg:ml-60 min-h-[calc(100vh-3.5rem)]">
                    <div className="max-w-6xl mx-auto px-2 sm:px-4 py-4 sm:py-6">
                        <div className="card-soft overflow-hidden">
                            <Outlet />
                            <ReauthDialog />
                            {appearanceOpen && (
                                <Modal title={t('appearance.title', { ns: 'common' })} onClose={() => setAppearanceOpen(false)} wide>
                                    <Suspense fallback={null}><AppearanceSettings /></Suspense>
                                </Modal>
                            )}
                        </div>
                    </div>
                </main>
            </div>
        </div>
    );
};

export default AdminLayout;
