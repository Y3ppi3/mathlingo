// src/components/layout/Navbar.tsx
import { useState, useEffect, JSX } from 'react';
import { Link, useLocation } from "react-router-dom";
import { Gamepad2, GraduationCap, Users, Trophy, Menu, X } from 'lucide-react';
import { useAuth } from "../../context/AuthContext";
import Wordmark from "../brand/Wordmark";
import Chubzik from "../mascot/Chubzik";
import { MascotAnchor } from "../../features/mascot/journey/MascotJourney";
import UserAvatar from "../ui/UserAvatar";
import UserMenu from "./UserMenu";
import SchemeSwitch from "../../appearance/SchemeSwitch";
import { useUser } from "../../hooks/useUser";
import { useTranslation } from "react-i18next";
import NotificationBell from "../../features/notifications/NotificationBell";
import MaintenanceBanner from "../../features/notifications/MaintenanceBanner";
import { useFeatures } from '../../features/flags/FeaturesContext';

// Основная навигация — единый источник и для десктопа, и для мобильного меню,
// чтобы ссылки не разъезжались (раньше на мобилке «Экзамен» и «Лидерборд»
// были недоступны: в шапке скрыты, в меню под аватаром их не было).
const NAV_LINKS: { to: string; labelKey: 'games' | 'exam' | 'tutors' | 'leaderboard'; icon: JSX.Element }[] = [
    { to: "/games", labelKey: "games", icon: <Gamepad2 className="w-4 h-4" /> },
    { to: "/exam", labelKey: "exam", icon: <GraduationCap className="w-4 h-4" /> },
    { to: "/tutors", labelKey: "tutors", icon: <Users className="w-4 h-4" /> },
    { to: "/games/leaderboard", labelKey: "leaderboard", icon: <Trophy className="w-4 h-4" /> },
];

function Navbar() {
    const { t } = useTranslation('navigation');
    const { status, isAuthenticated, logout } = useAuth();
    const { user, loading } = useUser();
    // Куда ведёт логотип: гостю — на лендинг, вошедшему — в кабинет (BUG-001).
    // Пока сессия проверяется, цель неизвестна — клик ничего не делает,
    // чтобы не увести на лендинг пользователя, который на самом деле вошёл.
    const logoTo = status === 'authenticated' ? '/dashboard' : '/';
    const { pathname } = useLocation();
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    // Отдельное состояние для мобильного меню-«бургера» (не путать с меню под аватаром).
    const [isNavOpen, setIsNavOpen] = useState(false);

    // Мобильное меню закрываем при переходе на другой маршрут.
    useEffect(() => { setIsNavOpen(false); }, [pathname]);

    const toggleMenu = () => setIsMenuOpen(!isMenuOpen);

    // Разделы, выключенные флагами (tutors, leaderboard), не показываются в меню.
    const { isOn } = useFeatures();
    const visibleLinks = NAV_LINKS.filter((l) => (l.labelKey === 'tutors' ? isOn('tutors') : l.labelKey === 'leaderboard' ? isOn('leaderboard') : true));

    // Активна ссылка с самым длинным совпадающим префиксом пути — иначе
    // «Лидерборд» (/games/leaderboard) подсвечивал бы и «Игры» (/games).
    const activeTo = (() => {
        const matches = visibleLinks.filter((l) => pathname === l.to || pathname.startsWith(l.to + '/'));
        if (!matches.length) return null;
        return matches.reduce((a, b) => (b.to.length > a.to.length ? b : a)).to;
    })();

    return (
        <nav className="bg-white/95 dark:bg-gray-900/95 backdrop-blur text-gray-900 dark:text-white fixed top-0 left-0 w-full z-50 border-b-2 border-gray-100 dark:border-gray-800 transition-colors">
            <div className="max-w-7xl mx-auto px-4">
                <div className="flex justify-between items-center gap-2 h-16">
                    {/* Левая часть: бургер (моб.) + лого + название + основная навигация */}
                    <div className="flex items-center gap-2 sm:gap-3 lg:gap-5 min-w-0">
                        {isAuthenticated && (
                            <button
                                type="button"
                                onClick={() => setIsNavOpen((v) => !v)}
                                aria-label={t('menu')}
                                aria-expanded={isNavOpen}
                                className="sm:hidden -ml-1 p-2 rounded-xl text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                            >
                                {isNavOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
                            </button>
                        )}
                        <Link
                            to={logoTo}
                            onClick={(e) => { if (status === 'loading') e.preventDefault(); }}
                            aria-label={status === 'authenticated' ? t('logoDashboard') : t('logoHome')}
                            className="flex items-center gap-2 sm:gap-2.5 min-w-0"
                            data-testid="brand-logo"
                        >
                            {/* Место Чубзика в шапке: сам он рисуется слоем путешествия
                                и может прилететь сюда из приветствия или лендинга. */}
                            <MascotAnchor
                                id="header"
                                className="h-9 w-9"
                                fallback={<Chubzik form="icon" size={36} decorative still />}
                            />
                            <Wordmark className="text-lg sm:text-xl pb-1" srOnlyBelow420={!isAuthenticated} />
                        </Link>
                        {isAuthenticated && (
                            <div className="hidden sm:flex items-center gap-1">
                                {visibleLinks.map((link) => {
                                    const active = activeTo === link.to;
                                    return (
                                        <Link
                                            key={link.to}
                                            to={link.to}
                                            className={`inline-flex items-center gap-1.5 px-2 lg:px-3 py-2 rounded-xl text-sm font-bold transition-colors ${
                                                active
                                                    ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                                                    : 'text-gray-500 dark:text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                                            }`}
                                        >
                                            <span className={active ? 'text-indigo-500 dark:text-indigo-400' : 'text-gray-400 dark:text-gray-500'}>
                                                {link.icon}
                                            </span>
                                            {t(link.labelKey)}
                                        </Link>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* Правая часть: аватар или кнопки входа */}
                    <div className="relative">
                        {status === 'loading' ? (
                            // Сессия ещё проверяется: ни кнопок входа (мелькали
                            // у вошедшего пользователя), ни заглушки аватара.
                            <div
                                className="h-9 w-9 rounded-full bg-gray-200 dark:bg-gray-700 animate-pulse"
                                role="status"
                                aria-label={t('profileLoading')}
                            />
                        ) : isAuthenticated ? (
                            <div className="flex items-center gap-1 sm:gap-2">
                                <NotificationBell />
                                <button
                                    type="button"
                                    onClick={toggleMenu}
                                    aria-label={t('profileMenu')}
                                    aria-expanded={isMenuOpen}
                                    data-testid="profile-menu-button"
                                    className="rounded-full ring-2 ring-transparent hover:ring-indigo-200 dark:hover:ring-indigo-500/40 transition-all"
                                >
                                    {loading ? (
                                        <div className="h-9 w-9 rounded-full bg-gray-200 dark:bg-gray-700 animate-pulse" />
                                    ) : (
                                        <UserAvatar
                                            username={user?.username || t('userFallback')}
                                            avatarId={user?.avatarId}
                                            size="sm"
                                        />
                                    )}
                                </button>

                                {!loading && user && (
                                    <UserMenu
                                        isOpen={isMenuOpen}
                                        onClose={() => setIsMenuOpen(false)}
                                        username={user.username}
                                        email={user.email}
                                        avatarId={user.avatarId}
                                        onLogout={logout}
                                    />
                                )}
                            </div>
                        ) : (
                            <div className="flex shrink-0 items-center gap-1 sm:gap-3">
                                <Link
                                    to="/login"
                                    className="whitespace-nowrap px-2 sm:px-3 py-2 rounded-xl text-sm font-bold text-gray-500 dark:text-gray-300 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                                >
                                    {t('login')}
                                </Link>
                                <Link
                                    to="/register"
                                    className="btn-3d whitespace-nowrap bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-3 sm:px-4 py-2 focus-visible:ring-brand-light"
                                >
                                    {t('register')}
                                </Link>
                            </div>
                        )}
                    </div>
                </div>

                {/* Мобильное меню-«бургер»: раскрывает основную навигацию на узких экранах */}
                {isAuthenticated && isNavOpen && (
                    <div className="sm:hidden border-t-2 border-gray-100 dark:border-gray-800 py-2 flex flex-col gap-1 animate-float-up">
                        {visibleLinks.map((link) => {
                            const active = activeTo === link.to;
                            return (
                                <Link
                                    key={link.to}
                                    to={link.to}
                                    className={`inline-flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-base font-bold transition-colors ${
                                        active
                                            ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                                            : 'text-gray-600 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800'
                                    }`}
                                >
                                    {link.icon}
                                    {t(link.labelKey)}
                                </Link>
                            );
                        })}
                        <div className="mt-1 flex items-center justify-between border-t border-gray-100 px-3 pt-2 dark:border-gray-800">
                            <span className="text-sm font-semibold text-gray-600 dark:text-gray-300">{t('theme', { ns: 'common' })}</span>
                            <SchemeSwitch />
                        </div>
                    </div>
                )}
            </div>
            <MaintenanceBanner />
        </nav>
    );
}

export default Navbar;
