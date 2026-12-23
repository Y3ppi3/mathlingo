// src/components/layout/UserMenu.tsx
import { useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { User, Home, Gamepad2, Settings, LogOut, Users, Wallet } from 'lucide-react';
import { useRole } from '../../features/roles/useRole';
import { useFeatures } from '../../features/flags/FeaturesContext';
import UserAvatar from '../ui/UserAvatar';
import ThemeToggle from '../ui/ThemeToggle';
import LanguageMenu from '../i18n/LanguageMenu';
import { useTranslation } from 'react-i18next';

interface UserMenuProps {
    username: string;
    email: string;
    avatarId?: number | null;
    onLogout: () => void;
    onClose: () => void;
    isOpen: boolean;
}

const ITEMS = [
    { to: '/profile', labelKey: 'profile', icon: User },
    { to: '/dashboard', labelKey: 'home', icon: Home },
    { to: '/games', labelKey: 'games', icon: Gamepad2 },
    { to: '/profile/settings', labelKey: 'settings', icon: Settings },
] as const;

const UserMenu = ({ username, email, avatarId, onLogout, onClose, isOpen }: UserMenuProps) => {
    const { t } = useTranslation('navigation');
    const menuRef = useRef<HTMLDivElement>(null);
    const role = useRole();
    const { isOn } = useFeatures();
    const items = [
        ...ITEMS,
        ...(role === 'teacher' ? [{ to: '/teacher', labelKey: 'teacherGroups', icon: Users } as const] : []),
        ...(role === 'university' ? [{ to: '/university', labelKey: 'university', icon: Users } as const] : []),
        ...(isOn('tariffs') ? [{ to: '/subscription', labelKey: 'subscription', icon: Wallet } as const] : []),
    ];

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent | TouchEvent) => {
            const target = event.target as Element | null;
            // Кнопка-аватар сама переключает меню: если закрыть его здесь,
            // следующий click по ней откроет меню снова (оно не закрывалось).
            if (target?.closest?.('[data-testid="profile-menu-button"]')) return;
            if (menuRef.current && !menuRef.current.contains(target as Node)) {
                onClose();
            }
        };
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        // Фокус ушёл из меню (Tab дальше, открылось окно правил и т. п.) — меню
        // закрывается: иначе оно оставалось висеть под модальным окном, и
        // после его закрытия Escape приходилось жать ещё раз.
        const handleFocus = (event: FocusEvent) => {
            const target = event.target as Element | null;
            if (target?.closest?.('[data-testid="profile-menu-button"]')) return;
            if (menuRef.current && target instanceof Node && !menuRef.current.contains(target)) onClose();
        };
        if (isOpen) {
            document.addEventListener('mousedown', handleClickOutside);
            document.addEventListener('touchstart', handleClickOutside);
            document.addEventListener('keydown', handleKey);
            document.addEventListener('focusin', handleFocus);
        }
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
            document.removeEventListener('keydown', handleKey);
            document.removeEventListener('focusin', handleFocus);
        };
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    return (
        <div
            ref={menuRef}
            className="absolute top-full right-0 mt-2 w-64 bg-white dark:bg-gray-800 rounded-3xl shadow-xl overflow-hidden z-50 border-2 border-gray-100 dark:border-gray-700 origin-top-right animate-pop-in"
        >
            {/* Заголовок с информацией о пользователе */}
            <div className="p-4 bg-gradient-to-r from-indigo-500 to-violet-500 text-white">
                <div className="flex items-center gap-3">
                    <div className="ring-2 ring-white/40 rounded-full">
                        <UserAvatar username={username} avatarId={avatarId} size="md" />
                    </div>
                    <div className="overflow-hidden">
                        <div className="font-extrabold truncate">{username}</div>
                        <div className="text-xs text-indigo-100 truncate">{email}</div>
                    </div>
                </div>
            </div>

            {/* Основные пункты меню */}
            <div className="py-1.5">
                {items.map(({ to, labelKey, icon: Icon }) => (
                    <Link
                        key={to}
                        to={to}
                        onClick={onClose}
                        className="flex items-center gap-3 px-4 py-2.5 mx-1.5 rounded-2xl text-gray-700 dark:text-gray-200 font-semibold hover:bg-indigo-50 dark:hover:bg-indigo-500/10 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                    >
                        <Icon className="w-5 h-5 text-gray-400 dark:text-gray-500" />
                        <span>{t(`userMenu.${labelKey}`)}</span>
                    </Link>
                ))}
            </div>

            <div className="border-t-2 border-gray-100 dark:border-gray-700" />

            {/* Тема/язык */}
            <div className="px-4 py-3 space-y-2.5">
                <div className="flex items-center justify-between">
                    <span className="text-gray-600 dark:text-gray-300 text-sm font-semibold">{t('theme', { ns: 'common' })}</span>
                    <ThemeToggle isCompact={true} />
                </div>
                <LanguageMenu />
            </div>

            <div className="border-t-2 border-gray-100 dark:border-gray-700" />

            {/* Выход */}
            <button
                onClick={() => { onLogout(); onClose(); }}
                className="w-full text-left px-4 py-3 flex items-center gap-3 text-cardinal dark:text-red-400 font-bold hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
            >
                <LogOut className="w-5 h-5" />
                <span>{t('userMenu.logout')}</span>
            </button>
        </div>
    );
};

export default UserMenu;
