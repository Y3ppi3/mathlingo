// src/pages/ProfilePage.tsx
//
// Профиль ученика. Статистика здесь раньше была захардкожена нулями
// («Уровень 1», «Очки 0», «Точность 0%») — страница не запрашивала ничего,
// кроме /api/me, и противоречила дашборду того же пользователя. Теперь обе
// страницы берут числа из одного источника — /gamification/dashboard.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import UserAvatar from '../components/ui/UserAvatar';
import { useUser } from '../hooks/useUser';
import { Settings, CheckCircle, Percent, Flame, Star, Gamepad2 } from 'lucide-react';
import { fetchStudentDashboard, StudentDashboard } from '../api/studentApi';

const LEVEL_LABEL: Record<string, string> = {
    school: 'Школьная программа',
    student: 'Студент',
    advanced: 'Продвинутый',
};

const plural = (n: number, one: string, few: string, many: string): string => {
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 14) return many;
    const mod10 = n % 10;
    if (mod10 === 1) return one;
    if (mod10 >= 2 && mod10 <= 4) return few;
    return many;
};

const ProfilePage = () => {
    const { user, loading, error } = useUser();
    const [dashboard, setDashboard] = useState<StudentDashboard | null>(null);

    useEffect(() => {
        // Статистика не критична для профиля: если не приехала, показываем
        // карточку пользователя без цифр, а не ошибку на всю страницу.
        fetchStudentDashboard().then(setDashboard).catch(() => setDashboard(null));
    }, []);

    if (loading) {
        return (
            <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
                <div className="container mx-auto px-4 mt-16 flex justify-center items-center h-96">
                    <div className="flex items-center gap-3 text-gray-400 dark:text-slate-400">
                        <div className="w-5 h-5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                        Загрузка профиля...
                    </div>
                </div>
            </div>
        );
    }

    if (error || !user) {
        return (
            <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
                <div className="container mx-auto px-4 mt-16 py-8">
                    <div className="bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-2xl p-8 text-center transition-colors">
                        <p className="text-red-500 dark:text-red-400 text-lg mb-4">
                            {error || 'Не удалось загрузить профиль'}
                        </p>
                        <Link
                            to="/dashboard"
                            className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-indigo-500 to-violet-500 hover:from-indigo-600 hover:to-violet-600 text-white text-sm font-medium rounded-xl transition-all"
                        >
                            Вернуться на главную
                        </Link>
                    </div>
                </div>
            </div>
        );
    }

    const a = dashboard?.activity;
    const dash = '—';
    const stats = [
        {
            label: 'Звёзд в играх',
            value: a ? String(a.game_stars) : dash,
            icon: <Star className="w-4 h-4" />, color: 'from-amber-500 to-orange-500',
        },
        {
            label: 'Уровней пройдено',
            value: a ? String(a.game_levels_done) : dash,
            icon: <Gamepad2 className="w-4 h-4" />, color: 'from-emerald-500 to-teal-500',
        },
        {
            label: 'Решено заданий',
            value: a ? String(a.total_attempts) : dash,
            icon: <CheckCircle className="w-4 h-4" />, color: 'from-indigo-500 to-blue-500',
        },
        {
            // Ноль процентов означал бы «всё неверно», а не «ещё не решал».
            label: 'Точность',
            value: a && a.total_attempts > 0 ? `${a.accuracy_pct}%` : dash,
            icon: <Percent className="w-4 h-4" />, color: 'from-violet-500 to-purple-500',
        },
    ];

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-8 mt-16">

                {/* Заголовок */}
                <div className="mb-8 flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold text-gray-900 dark:text-white transition-colors">
                            Профиль
                        </h1>
                        <p className="text-gray-400 dark:text-slate-400 mt-1 text-sm transition-colors">
                            Ваша личная страница
                        </p>
                    </div>
                    <Link
                        to="/profile/settings"
                        className="inline-flex items-center gap-2 px-4 py-2.5 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 hover:border-indigo-300 dark:hover:border-indigo-500/50 text-gray-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 rounded-xl text-sm font-medium transition-all"
                    >
                        <Settings className="w-4 h-4" />
                        Настройки
                    </Link>
                </div>

                <div className="space-y-6">

                    {/* — Карточка пользователя — */}
                    <div className="bg-white dark:bg-slate-800/50 border border-gray-200 dark:border-slate-700 rounded-2xl p-6 backdrop-blur transition-colors">
                        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
                            <UserAvatar
                                username={user.username}
                                avatarId={user.avatarId}
                                size="lg"
                            />
                            <div className="text-center sm:text-left">
                                <h2 className="text-2xl font-bold text-gray-900 dark:text-white transition-colors">
                                    {user.username}
                                </h2>
                                <p className="text-gray-400 dark:text-slate-400 mt-1 transition-colors">
                                    {user.email}
                                </p>
                                {/* Раньше здесь стояло «Уровень 1» — число, не
                                    отражавшее ничего. Показываем учебный уровень
                                    (school/student/advanced), который ученик выбрал
                                    сам, очки и серию дней. */}
                                <div className="mt-3 flex flex-wrap items-center gap-2">
                                    {user.level && (
                                        <span className="inline-flex items-center px-3 py-1 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-100 dark:border-indigo-500/20 rounded-full text-xs font-medium text-indigo-600 dark:text-indigo-400 transition-colors">
                                            {LEVEL_LABEL[user.level] ?? user.level}
                                        </span>
                                    )}
                                    {a && (
                                        <span className="inline-flex items-center gap-1 px-3 py-1 bg-amber-50 dark:bg-amber-500/10 border border-amber-100 dark:border-amber-500/20 rounded-full text-xs font-medium text-amber-600 dark:text-amber-400 transition-colors">
                                            {a.total_points} {plural(a.total_points, 'очко', 'очка', 'очков')}
                                        </span>
                                    )}
                                    {a && a.streak_days > 0 && (
                                        <span className="inline-flex items-center gap-1 px-3 py-1 bg-orange-50 dark:bg-orange-500/10 border border-orange-100 dark:border-orange-500/20 rounded-full text-xs font-medium text-orange-600 dark:text-orange-400 transition-colors">
                                            <Flame className="w-3 h-3" />
                                            {a.streak_days} {plural(a.streak_days, 'день', 'дня', 'дней')} подряд
                                        </span>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* — Статистика — */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        {stats.map((s) => (
                            <div
                                key={s.label}
                                className="bg-white dark:bg-slate-800/50 border border-gray-200 dark:border-slate-700 rounded-2xl p-4 backdrop-blur transition-colors"
                            >
                                <div className={`inline-flex p-2 rounded-lg bg-gradient-to-br ${s.color} text-white mb-3`}>
                                    {s.icon}
                                </div>
                                <div className="text-xl font-bold text-gray-900 dark:text-white transition-colors">
                                    {s.value}
                                </div>
                                <div className="text-xs text-gray-400 dark:text-slate-500 mt-0.5 transition-colors">
                                    {s.label}
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* — Достижения — */}
                    <div className="bg-white dark:bg-slate-800/50 border border-gray-200 dark:border-slate-700 rounded-2xl p-6 backdrop-blur transition-colors">
                        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4 transition-colors">
                            Достижения
                        </h3>
                        <div className="py-6 text-center">
                            <p className="text-sm text-gray-400 dark:text-slate-500 transition-colors">
                                У вас пока нет достижений.{' '}
                                <Link
                                    to="/dashboard"
                                    className="text-indigo-500 dark:text-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                                >
                                    Продолжите обучение
                                </Link>
                                , чтобы получить их!
                            </p>
                        </div>
                    </div>

                </div>
            </div>
        </div>
    );
};

export default ProfilePage;