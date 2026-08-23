import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
    BookOpen, Map, Sparkles, CheckCircle, Percent,
    Flame, Clock, Sigma, TrendingUp, Star, Gamepad2
} from "lucide-react";
import { fetchStudentDashboard, StudentDashboard } from "../api/studentApi";
import { useUser } from "../hooks/useUser";
import { API_BASE } from "../config/apiBase";
import ProgressBar from "../components/ui/ProgressBar";
import MyAssignments from "../components/tutor/MyAssignments";
import MySessions from "../components/tutor/MySessions";
import mascot from "../assets/logo.png";

interface Subject {
    id: number;
    name: string;
    code: string;
    description: string;
    icon: string;
    is_active: boolean;
}

const LEVEL_LABEL: Record<string, string> = {
    basic: "Базовый", standard: "Стандартный", advanced: "Продвинутый",
};

const formatRelativeTime = (ms: number | null): string => {
    if (ms == null) return "—";
    const seconds = Math.round(ms / 1000);
    if (seconds < 60) return `${seconds} сек`;
    return `${Math.round(seconds / 60)} мин`;
};

const formatDate = (isoDate: string): string =>
    new Date(isoDate).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });

/** Русское склонение: 1 день, 2 дня, 5 дней. «1 дн.» читается как сокращение отчёта. */
const plural = (n: number, one: string, few: string, many: string): string => {
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 14) return many;
    const mod10 = n % 10;
    if (mod10 === 1) return one;
    if (mod10 >= 2 && mod10 <= 4) return few;
    return many;
};

const formatStreak = (days: number): string =>
    days === 0 ? "—" : `${days} ${plural(days, "день", "дня", "дней")}`;

/** Минуты в человеческий вид: «45 мин», «1 ч 12 мин», «3 ч». */
const formatMinutes = (minutes: number): string => {
    if (minutes <= 0) return "—";
    if (minutes < 60) return `${minutes} мин`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} ч ${rest} мин` : `${hours} ч`;
};

/**
 * Точность без попыток — не «0 %», а прочерк: ноль процентов означает «всё
 * неверно», а не «ещё ничего не решал».
 */
const formatAccuracy = (stats?: { total_attempts: number; accuracy_pct: number }): string =>
    !stats || stats.total_attempts === 0 ? "—" : `${stats.accuracy_pct}%`;

const STARS_MAX = 3;
const starRow = (stars: number): string =>
    "★".repeat(Math.max(0, Math.min(STARS_MAX, stars))) + "☆".repeat(Math.max(0, STARS_MAX - stars));

const API_URL = API_BASE;

const Dashboard = () => {
    // Имя берём из общего useUser, а не своим запросом /api/me: тот же ответ
    // на странице уже запрашивают навбар и контекст авторизации, и лишний
    // вызов стоит серверу проверки токена и перевыпуска CSRF-токена.
    const { user: userData } = useUser();
    const [subjects, setSubjects]   = useState<Subject[]>([]);
    const [dashboard, setDashboard] = useState<StudentDashboard | null>(null);
    const [error, setError]         = useState("");
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        const fetchSubjects = async () => {
            try {
                const response = await fetch(`${API_URL}/api/subjects/`, {
                    method: "GET",
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                });
                if (!response.ok) throw new Error("Не удалось загрузить предметы");
                setSubjects(await response.json());
            } catch (err: unknown) {
                setError(err instanceof Error ? err.message : "Неизвестная ошибка");
            }
        };

        const loadDashboard = async () => {
            try {
                setDashboard(await fetchStudentDashboard());
            } catch (err) {
                console.error("Не удалось загрузить сводку активности:", err);
            }
        };

        Promise.all([fetchSubjects(), loadDashboard()]).finally(() => setIsLoading(false));
    }, []);

    const stats = dashboard?.activity;
    const STATS = [
        { label: "Уровней в играх", value: String(stats?.game_levels_done ?? 0), icon: <Gamepad2 className="w-5 h-5" />, color: "from-emerald-500 to-teal-500" },
        { label: "Звёзд собрано", value: String(stats?.game_stars ?? 0), icon: <Star className="w-5 h-5" />, color: "from-amber-500 to-orange-500" },
        { label: "Решено заданий", value: String(stats?.total_attempts ?? 0), icon: <CheckCircle className="w-5 h-5" />, color: "from-indigo-500 to-blue-500" },
        { label: "Правильных ответов", value: formatAccuracy(stats), icon: <Percent className="w-5 h-5" />, color: "from-violet-500 to-purple-500" },
        { label: "Серия дней", value: formatStreak(stats?.streak_days ?? 0), icon: <Flame className="w-5 h-5" />, color: "from-orange-500 to-red-500" },
        { label: "Время обучения", value: formatMinutes(stats?.total_time_minutes ?? 0), icon: <Clock className="w-5 h-5" />, color: "from-sky-500 to-cyan-500" },
    ];

    if (error) {
        return (
            <div className="mt-16 container mx-auto px-4 py-6">
                <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-4 text-red-600 dark:text-red-400">
                    Ошибка: {error}
                </div>
            </div>
        );
    }

    if (isLoading) {
        return (
            <div className="mt-16 container mx-auto px-4 py-6">
                <div className="flex items-center gap-3 text-gray-500 dark:text-gray-400">
                    <div className="w-5 h-5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                    Загрузка...
                </div>
            </div>
        );
    }

    return (
        <div className="mt-16 min-h-screen bg-gray-50 dark:bg-gray-900 transition-colors">
            <div className="max-w-7xl mx-auto px-4 py-8">

                {/* Заголовок */}
                <div className="flex items-center gap-4 mb-8">
                    <img src={mascot} alt="" className="w-14 h-14 object-contain hidden sm:block" />
                    <div>
                        <p className="text-gray-400 dark:text-slate-400 text-sm mb-0.5">
                            С возвращением 👋
                        </p>
                        <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white">
                            {userData?.username}
                        </h1>
                    </div>
                </div>

                {/* Хук вовлечения: занятия и задания от репетитора наверху.
                    Обе секции сами прячутся, если репетитора/активности нет —
                    никакого давления на тех, кто занимается сам. */}
                <MySessions />
                <MyAssignments />

                {/* Статистика */}
                {/* Шесть карточек: сетка кратна шести (2/3/6), иначе последняя
                    висит на второй строке в одиночестве. */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4 mb-8">
                    {STATS.map((s) => (
                        <div key={s.label} className="card-soft p-4 sm:p-5 animate-pop-in">
                            <div className={`inline-flex p-2.5 rounded-2xl bg-gradient-to-br ${s.color} mb-3 text-white`}>
                                {s.icon}
                            </div>
                            <div className="text-2xl font-extrabold text-gray-900 dark:text-white mb-0.5">
                                {s.value}
                            </div>
                            <div className="text-sm text-gray-400 dark:text-slate-400">
                                {s.label}
                            </div>
                        </div>
                    ))}
                </div>

                {/* Активность + Прогресс */}
                <div className="grid lg:grid-cols-3 gap-6 mb-6">

                    {/* Последняя активность */}
                    <div className="lg:col-span-2 card-soft p-6">
                        <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2">
                            <TrendingUp className="w-5 h-5 text-indigo-500 dark:text-indigo-400" />
                            Последняя активность
                        </h2>
                        {dashboard && dashboard.recent_activity.length === 0 ? (
                            <p className="text-sm text-gray-400 dark:text-slate-500 py-6 text-center transition-colors">
                                Пока пусто.{" "}
                                <Link to="/games" className="text-indigo-500 hover:text-indigo-600">
                                    Начните с любой игры
                                </Link>{" "}
                                — или выберите предмет ниже.
                            </p>
                        ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full">
                                <thead>
                                <tr className="text-xs text-gray-400 dark:text-slate-500 uppercase tracking-wider border-b border-gray-100 dark:border-slate-700 transition-colors">
                                    <th className="text-left pb-3 font-medium">Занятие</th>
                                    <th className="text-left pb-3 font-medium">Тема</th>
                                    <th className="text-left pb-3 font-medium">Результат</th>
                                    <th className="text-left pb-3 font-medium">Время</th>
                                    <th className="text-left pb-3 font-medium">Дата</th>
                                </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-50 dark:divide-slate-800 transition-colors">
                                {/* Ключ составной: id уникален только внутри своей половины ленты
                                    (попытки и пройденные уровни игр — разные таблицы). */}
                                {dashboard?.recent_activity.map((r) => (
                                    <tr key={`${r.kind}-${r.id}`} className="hover:bg-gray-50 dark:hover:bg-slate-700/30 transition-colors">
                                        <td className="py-3 text-sm text-indigo-600 dark:text-indigo-300 transition-colors">
                                            {r.icon && <span className="mr-1.5">{r.icon}</span>}
                                            {r.title}
                                        </td>
                                        <td className="py-3">
                                                <span className="text-xs bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-300 rounded-full px-2.5 py-1 transition-colors">
                                                    {r.topic}
                                                </span>
                                        </td>
                                        {/* У игрового уровня результат — звёзды, а не «верно/неверно»:
                                            раньше любая игра показывалась как «Верно» и это ничего не значило. */}
                                        <td className="py-3">
                                            {r.stars !== null ? (
                                                <span className="text-sm text-bee-500 dark:text-amber-400" title={`${r.stars} из ${STARS_MAX}`}>
                                                    {starRow(r.stars)}
                                                </span>
                                            ) : (
                                                <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${
                                                    r.is_correct
                                                        ? "bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400"
                                                        : "bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400"
                                                } transition-colors`}>
                                                    {r.is_correct ? "Верно" : "Неверно"}
                                                </span>
                                            )}
                                        </td>
                                        <td className="py-3 text-sm text-gray-400 dark:text-slate-400 transition-colors">
                                            {formatRelativeTime(r.time_spent_ms)}
                                        </td>
                                        <td className="py-3 text-sm text-gray-300 dark:text-slate-500 transition-colors">
                                            {formatDate(r.created_at)}
                                        </td>
                                    </tr>
                                ))}
                                </tbody>
                            </table>
                        </div>
                        )}
                    </div>

                    {/* Прогресс: сначала игры (основной способ заниматься), потом темы */}
                    <div className="card-soft p-6 space-y-6">
                        <div>
                            <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2">
                                <Gamepad2 className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
                                Звёзды в играх
                            </h2>
                            {dashboard && dashboard.games_progress.length === 0 ? (
                                <p className="text-sm text-gray-400 dark:text-slate-500 transition-colors">
                                    Ещё не сыграно ни одного уровня.{" "}
                                    <Link to="/games" className="text-indigo-500 hover:text-indigo-600">
                                        Выбрать игру
                                    </Link>
                                </p>
                            ) : (
                                <div className="space-y-4">
                                    {dashboard?.games_progress.map((g) => (
                                        <div key={g.category}>
                                            <div className="flex items-center justify-between mb-1.5">
                                                <span className="text-sm font-bold text-gray-700 dark:text-slate-200">
                                                    {g.category}
                                                </span>
                                                <span className="text-sm text-amber-600 dark:text-amber-400 font-bold">
                                                    {g.stars} / {g.max_stars} ★
                                                </span>
                                            </div>
                                            <ProgressBar
                                                progress={g.max_stars ? Math.round((g.stars / g.max_stars) * 100) : 0}
                                                tone="brand"
                                            />
                                            <div className="text-xs text-gray-400 dark:text-slate-500 mt-1">
                                                {g.games} {plural(g.games, "игра", "игры", "игр")},{" "}
                                                {g.levels} {plural(g.levels, "уровень", "уровня", "уровней")}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div>
                        <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5">
                            Прогресс по разделам
                        </h2>
                        {dashboard && dashboard.topics_progress.length === 0 ? (
                            <p className="text-sm text-gray-400 dark:text-slate-500 transition-colors">
                                Пока нет данных — пройдите диагностику или пару заданий по теме.
                            </p>
                        ) : (
                        <div className="space-y-4">
                            {dashboard?.topics_progress.map((t) => (
                                <div key={t.skill_id}>
                                    <div className="flex items-center justify-between mb-1.5">
                                        <span className="text-sm font-bold text-gray-700 dark:text-slate-200">
                                            {t.skill_name}
                                        </span>
                                        <span className="text-sm text-indigo-600 dark:text-indigo-400 font-bold">
                                            {LEVEL_LABEL[t.level] ?? t.level}
                                        </span>
                                    </div>
                                    <ProgressBar progress={t.progress_pct} tone="brand" />
                                    <div className="text-xs text-gray-400 dark:text-slate-500 mt-1">
                                        {t.done} {plural(t.done, "задание", "задания", "заданий")} выполнено
                                    </div>
                                </div>
                            ))}
                        </div>
                        )}
                        </div>
                    </div>
                </div>

                {/* Доступные предметы */}
                <div className="mb-6">
                    <h3 className="text-lg font-extrabold mb-4 text-gray-900 dark:text-white">
                        Доступные предметы
                    </h3>
                    {subjects.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                            {subjects.map((subject) => (
                                <div key={subject.id} className="card-interactive p-5 flex flex-col">
                                    <div className="flex items-center gap-3 mb-3">
                                        {/* Иконка есть не у всех разделов. Без запасного варианта
                                            заголовки съезжали относительно соседних карточек. */}
                                        {subject.icon ? (
                                            <img
                                                src={subject.icon}
                                                alt=""
                                                className="w-11 h-11 rounded-2xl object-cover flex-shrink-0"
                                            />
                                        ) : (
                                            <div
                                                aria-hidden
                                                className="w-11 h-11 rounded-2xl bg-brand/10 text-brand dark:text-brand-light flex items-center justify-center text-lg font-extrabold flex-shrink-0"
                                            >
                                                {subject.name.trim().charAt(0).toUpperCase()}
                                            </div>
                                        )}
                                        <h3 className="text-base font-extrabold text-gray-900 dark:text-white">
                                            {subject.name}
                                        </h3>
                                    </div>
                                    <p className="text-sm text-gray-500 dark:text-slate-400 line-clamp-2 mb-4">
                                        {subject.description?.trim()
                                            || 'Задания и карта приключения по этому разделу.'}
                                    </p>
                                    <div className="flex gap-2 mt-auto">
                                        <Link
                                            to={`/subject/${subject.id}/tasks`}
                                            className="btn-3d flex-1 bg-macaw hover:brightness-105 border-macaw-shade text-white text-sm px-3 py-2 focus-visible:ring-macaw-light"
                                        >
                                            <BookOpen className="w-4 h-4" />
                                            Обычный
                                        </Link>
                                        <Link
                                            to={`/subject/${subject.id}/map`}
                                            className="btn-3d flex-1 bg-brand-accent hover:brightness-105 border-brand-deep text-white text-sm px-3 py-2 focus-visible:ring-brand-light"
                                        >
                                            <Map className="w-4 h-4" />
                                            Приключение
                                        </Link>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="card-soft p-10 text-center">
                            <p className="text-gray-400 dark:text-slate-500">
                                Предметы не найдены
                            </p>
                        </div>
                    )}
                </div>

                {/* Быстрые ссылки + баннер */}
                <div className="grid sm:grid-cols-2 gap-4">
                    <Link
                        to={subjects.length > 0 ? `/subject/${subjects[0].id}/tasks` : "#"}
                        className="flex items-center gap-4 bg-gradient-to-r from-indigo-50 to-blue-50 dark:from-indigo-500/10 dark:to-blue-500/10 border border-indigo-200 dark:border-indigo-500/30 hover:border-indigo-300 dark:hover:border-indigo-500/50 rounded-2xl p-5 transition-all group"
                    >
                        <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-500 flex items-center justify-center flex-shrink-0">
                            <Sigma className="w-6 h-6 text-white" />
                        </div>
                        <div>
                            <div className="font-semibold text-gray-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-300 transition-colors">
                                Перейти к заданиям
                            </div>
                            <div className="text-sm text-gray-400 dark:text-slate-400 transition-colors">
                                Продолжить обучение с того места
                            </div>
                        </div>
                    </Link>

                    <Link
                        to={subjects.length > 0 ? `/subject/${subjects[0].id}/map` : "#"}
                        className={`flex items-center gap-4 bg-gradient-to-r from-purple-50 to-indigo-50 dark:from-purple-500/10 dark:to-indigo-500/10 border border-purple-200 dark:border-purple-500/30 hover:border-purple-300 dark:hover:border-purple-500/50 rounded-2xl p-5 transition-all group ${
                            subjects.length === 0 ? "opacity-50 pointer-events-none" : ""
                        }`}
                    >
                        <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-purple-500 to-indigo-500 flex items-center justify-center flex-shrink-0">
                            <Sparkles className="w-6 h-6 text-white" />
                        </div>
                        <div>
                            <div className="font-semibold text-gray-900 dark:text-white group-hover:text-purple-600 dark:group-hover:text-purple-300 transition-colors">
                                Начать приключение
                            </div>
                            <div className="text-sm text-gray-400 dark:text-slate-400 transition-colors">
                                Изучайте математику в игровой форме
                            </div>
                        </div>
                    </Link>
                </div>

            </div>
        </div>
    );
};

export default Dashboard;