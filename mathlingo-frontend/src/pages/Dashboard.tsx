import { useEffect, useState } from "react";
import PlanCard from "../components/learning/PlanCard";
import InvitationsCard from "../components/roles/InvitationsCard";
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
import TopicAssignmentsCard from "../components/learning/TopicAssignmentsCard";
import MySessions from "../components/tutor/MySessions";
import PilotCard from "../components/learning/PilotCard";
import Chubzik from "../components/mascot/Chubzik";
import { MascotAnchor } from "../features/mascot/journey/MascotJourney";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

interface Subject {
    id: number;
    name: string;
    code: string;
    description: string;
    icon: string;
    is_active: boolean;
}

type TFn = TFunction<'dashboard'>;

const formatRelativeTime = (ms: number | null, t: TFn): string => {
    if (ms == null) return "—";
    const seconds = Math.round(ms / 1000);
    if (seconds < 60) return t("seconds", { count: seconds });
    return t("minutes", { count: Math.round(seconds / 60) });
};

// Дата в формате выбранного языка интерфейса (Intl, без ручных шаблонов).
const formatDate = (isoDate: string, locale: string): string =>
    new Date(isoDate).toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" });

const formatStreak = (days: number, t: TFn): string =>
    days === 0 ? "—" : t("days", { count: days });

/** Минуты в человеческий вид: «45 мин», «1 ч 12 мин», «3 ч». */
const formatMinutes = (minutes: number, t: TFn): string => {
    if (minutes <= 0) return "—";
    if (minutes < 60) return t("minutes", { count: minutes });
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? t("hoursMinutes", { hours, minutes: rest }) : t("hours", { hours });
};

/**
 * Точность без попыток — не «0 %», а прочерк: ноль процентов означает «всё
 * неверно», а не «ещё ничего не решал». Процент — через Intl: в немецком и
 * французском, например, перед знаком процента ставится пробел.
 */
const formatAccuracy = (locale: string, stats?: { total_attempts: number; accuracy_pct: number }): string =>
    !stats || stats.total_attempts === 0
        ? "—"
        : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(stats.accuracy_pct / 100);

const TOPIC_LEVELS = ["basic", "standard", "advanced"] as const;
const isTopicLevel = (v: string): v is (typeof TOPIC_LEVELS)[number] => (TOPIC_LEVELS as readonly string[]).includes(v);

const STARS_MAX = 3;
const starRow = (stars: number): string =>
    "★".repeat(Math.max(0, Math.min(STARS_MAX, stars))) + "☆".repeat(Math.max(0, STARS_MAX - stars));

const API_URL = API_BASE;

const Dashboard = () => {
    // Имя берём из общего useUser, а не своим запросом /api/me: тот же ответ
    // на странице уже запрашивают навбар и контекст авторизации, и лишний
    // вызов стоит серверу проверки токена и перевыпуска CSRF-токена.
    const { user: userData } = useUser();
    const { t, i18n } = useTranslation('dashboard');
    const locale = i18n.language;
    const [subjects, setSubjects]   = useState<Subject[]>([]);
    const [dashboard, setDashboard] = useState<StudentDashboard | null>(null);
    // Ошибка загрузки — флаг; текст берётся из перевода при рендере, чтобы
    // смена языка меняла и его.
    const [error, setError]         = useState(false);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        const fetchSubjects = async () => {
            try {
                const response = await fetch(`${API_URL}/api/subjects/`, {
                    method: "GET",
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                setSubjects(await response.json());
            } catch (err: unknown) {
                console.error("Не удалось загрузить предметы:", err);
                setError(true);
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
        { label: t("stats.gameLevels"), value: String(stats?.game_levels_done ?? 0), icon: <Gamepad2 className="w-5 h-5" />, color: "from-emerald-500 to-teal-500" },
        { label: t("stats.stars"), value: String(stats?.game_stars ?? 0), icon: <Star className="w-5 h-5" />, color: "from-amber-500 to-orange-500" },
        { label: t("stats.attempts"), value: String(stats?.total_attempts ?? 0), icon: <CheckCircle className="w-5 h-5" />, color: "from-indigo-500 to-blue-500" },
        { label: t("stats.accuracy"), value: formatAccuracy(locale, stats), icon: <Percent className="w-5 h-5" />, color: "from-violet-500 to-purple-500" },
        { label: t("stats.streak"), value: formatStreak(stats?.streak_days ?? 0, t), icon: <Flame className="w-5 h-5" />, color: "from-orange-500 to-red-500" },
        { label: t("stats.time"), value: formatMinutes(stats?.total_time_minutes ?? 0, t), icon: <Clock className="w-5 h-5" />, color: "from-sky-500 to-cyan-500" },
    ];

    if (error) {
        return (
            <div className="mt-16 container mx-auto px-4 py-6">
                <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-4 text-red-600 dark:text-red-400">
                    {t("loadError", { message: t("subjectsFailed") })}
                </div>
            </div>
        );
    }

    if (isLoading) {
        return (
            <div className="mt-16 container mx-auto px-4 py-6">
                <div className="flex items-center gap-3 text-gray-500 dark:text-gray-400">
                    <div className="w-5 h-5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                    {t("loading", { ns: "common" })}
                </div>
            </div>
        );
    }

    return (
        <div className="mt-16 min-h-screen bg-gray-50 dark:bg-gray-900 transition-colors">
            <div className="max-w-7xl mx-auto px-4 py-8">

                {/* Заголовок */}
                <div className="flex items-center gap-4 mb-8">
                    {/* Чубзик приветствия; при прокрутке вниз тот же персонаж
                        плавно уезжает в шапку и возвращается при прокрутке вверх. */}
                    <MascotAnchor
                        id="welcome"
                        linked
                        className="w-16 h-16 sm:w-24 sm:h-24"
                        scene={{ emotion: "happy", motion: "idle" }}
                        arrive={{ emotion: "happy", motion: "wave" }}
                        fallback={<Chubzik emotion="happy" size={96} decorative className="w-full h-full" />}
                    />
                    <div className="min-w-0">
                        <p className="text-gray-400 dark:text-slate-400 text-sm mb-0.5">
                            {t("welcome")} 👋
                        </p>
                        <h1 className="text-3xl font-extrabold break-words text-gray-900 dark:text-white">
                            {userData?.username}
                        </h1>
                    </div>
                </div>

                {/* Хук вовлечения: занятия и задания от репетитора наверху.
                    Обе секции сами прячутся, если репетитора/активности нет —
                    никакого давления на тех, кто занимается сам. */}
                <MySessions />
                <MyAssignments />
                <TopicAssignmentsCard />

                {/* План и пилот — ниже назначений преподавателя; без флагов пусто. */}
                <InvitationsCard />
                <PlanCard />
                <PilotCard />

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
                    <div className="min-w-0 lg:col-span-2 card-soft p-6">
                        <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2">
                            <TrendingUp className="w-5 h-5 text-indigo-500 dark:text-indigo-400" />
                            {t("recent.title")}
                        </h2>
                        {dashboard && dashboard.recent_activity.length === 0 ? (
                            <p className="text-sm text-gray-400 dark:text-slate-500 py-6 text-center transition-colors">
                                {t("recent.empty")}{" "}
                                <Link to="/games" className="text-indigo-500 hover:text-indigo-600">
                                    {t("recent.emptyLink")}
                                </Link>{" "}
                                {t("recent.emptyTail")}
                            </p>
                        ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full">
                                <thead>
                                <tr className="text-xs text-gray-400 dark:text-slate-500 uppercase tracking-wider border-b border-gray-100 dark:border-slate-700 transition-colors">
                                    <th className="text-left pb-3 font-medium">{t("recent.colActivity")}</th>
                                    <th className="text-left pb-3 font-medium">{t("recent.colTopic")}</th>
                                    <th className="text-left pb-3 font-medium">{t("recent.colResult")}</th>
                                    <th className="text-left pb-3 font-medium">{t("recent.colTime")}</th>
                                    <th className="text-left pb-3 font-medium">{t("recent.colDate")}</th>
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
                                                <span className="text-sm text-bee-500 dark:text-amber-400" title={t("recent.starsOf", { stars: r.stars, max: STARS_MAX })}>
                                                    {starRow(r.stars)}
                                                </span>
                                            ) : (
                                                <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${
                                                    r.is_correct
                                                        ? "bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400"
                                                        : "bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400"
                                                } transition-colors`}>
                                                    {r.is_correct ? t("recent.correct") : t("recent.incorrect")}
                                                </span>
                                            )}
                                        </td>
                                        <td className="py-3 text-sm text-gray-400 dark:text-slate-400 transition-colors">
                                            {formatRelativeTime(r.time_spent_ms, t)}
                                        </td>
                                        <td className="py-3 text-sm text-gray-300 dark:text-slate-500 transition-colors">
                                            {formatDate(r.created_at, locale)}
                                        </td>
                                    </tr>
                                ))}
                                </tbody>
                            </table>
                        </div>
                        )}
                    </div>

                    {/* Прогресс: сначала игры (основной способ заниматься), потом темы */}
                    <div className="min-w-0 card-soft p-6 space-y-6">
                        <div>
                            <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2">
                                <Gamepad2 className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
                                {t("gamesProgress.title")}
                            </h2>
                            {dashboard && dashboard.games_progress.length === 0 ? (
                                <p className="text-sm text-gray-400 dark:text-slate-500 transition-colors">
                                    {t("gamesProgress.empty")}{" "}
                                    <Link to="/games" className="text-indigo-500 hover:text-indigo-600">
                                        {t("gamesProgress.emptyLink")}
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
                                                {t("gamesProgress.games", { count: g.games })},{" "}
                                                {t("gamesProgress.levels", { count: g.levels })}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div>
                        <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5">
                            {t("topics.title")}
                        </h2>
                        {dashboard && dashboard.topics_progress.length === 0 ? (
                            <p className="text-sm text-gray-400 dark:text-slate-500 transition-colors">
                                {t("topics.empty")}
                            </p>
                        ) : (
                        <div className="space-y-4">
                            {dashboard?.topics_progress.map((tp) => (
                                <div key={tp.skill_id}>
                                    <div className="flex items-center justify-between mb-1.5">
                                        <span className="text-sm font-bold text-gray-700 dark:text-slate-200">
                                            {tp.skill_name}
                                        </span>
                                        <span className="text-sm text-indigo-600 dark:text-indigo-400 font-bold">
                                            {isTopicLevel(tp.level) ? t(`topics.level.${tp.level}`) : tp.level}
                                        </span>
                                    </div>
                                    <ProgressBar progress={tp.progress_pct} tone="brand" />
                                    <div className="text-xs text-gray-400 dark:text-slate-500 mt-1">
                                        {t("topics.done", { count: tp.done })}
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
                        {t("subjects.title")}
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
                                            || t("subjects.fallbackDesc")}
                                    </p>
                                    <div className="flex gap-2 mt-auto">
                                        <Link
                                            to={`/subject/${subject.id}/tasks`}
                                            className="btn-3d flex-1 bg-macaw hover:brightness-105 border-macaw-shade text-white text-sm px-3 py-2 focus-visible:ring-macaw-light"
                                        >
                                            <BookOpen className="w-4 h-4" />
                                            {t("subjects.regular")}
                                        </Link>
                                        <Link
                                            to={`/subject/${subject.id}/map`}
                                            className="btn-3d flex-1 bg-brand-accent hover:brightness-105 border-brand-deep text-white text-sm px-3 py-2 focus-visible:ring-brand-light"
                                        >
                                            <Map className="w-4 h-4" />
                                            {t("subjects.adventure")}
                                        </Link>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="card-soft p-10 text-center">
                            <p className="text-gray-400 dark:text-slate-500">
                                {t("subjects.empty")}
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
                                {t("quick.tasks")}
                            </div>
                            <div className="text-sm text-gray-400 dark:text-slate-400 transition-colors">
                                {t("quick.tasksDesc")}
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
                                {t("quick.adventure")}
                            </div>
                            <div className="text-sm text-gray-400 dark:text-slate-400 transition-colors">
                                {t("quick.adventureDesc")}
                            </div>
                        </div>
                    </Link>
                </div>

            </div>
        </div>
    );
};

export default Dashboard;