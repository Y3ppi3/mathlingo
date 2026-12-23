import { useEffect, useState } from "react";
import { needsOnboarding } from "../features/onboarding/needsOnboarding";
import { Link, useNavigate } from "react-router-dom";
import { GraduationCap, BookOpen, ArrowRight, ArrowLeft } from "lucide-react";
import { api, registerUser } from "../api/studentApi";
import Chubzik from "../components/mascot/Chubzik";
import { MascotAnchor } from "../features/mascot/journey/MascotJourney";
import { useTranslation } from "react-i18next";
import LanguageSelect from "../components/i18n/LanguageSelect";
import { useAuth } from "../context/AuthContext";
import { inviteReturn, pendingTeacherInvite } from "../features/roles/pendingInvite";

type Role = "student" | "teacher";

interface RegisterForm {
    username: string;
    email: string;
    password: string;
}

function Register() {
    const [step, setStep] = useState<1 | 2>(1);
    const [role, setRole] = useState<Role | null>(null);
    const [form, setForm] = useState<RegisterForm>({ username: "", email: "", password: "" });
    const [message, setMessage] = useState("");
    const [isError, setIsError] = useState(false);
    const { t } = useTranslation('auth');
    // Флаг registration (docs/FEATURE_FLAGS.md): публичный статус без деталей
    // системы. Не ответил — форму не прячем: сервер всё равно проверит сам.
    const [closed, setClosed] = useState(false);
    // Преподавателя можно выбрать, только когда сервер это разрешает.
    const [teacherOpen, setTeacherOpen] = useState(false);
    const { login } = useAuth();
    const navigate = useNavigate();
    useEffect(() => {
        let alive = true;
        api.get('/api/public/status')
            .then((r) => {
                if (!alive) return;
                if (r.data?.registration === false) setClosed(true);
                setTeacherOpen(r.data?.teacher_registration === true);
            })
            .catch(() => {});
        return () => { alive = false; };
    }, []);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setForm({ ...form, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setMessage("");
        setIsError(false);

        try {
            const chosen = role ?? "student";
            await registerUser(form.username, form.email, form.password, chosen);
            setMessage(t("register.success"));
            // Преподавателя и приглашённого ученика ведём дальше сразу.
            const next = chosen === "teacher" && !pendingTeacherInvite() ? "/teacher"
                : inviteReturn() ?? (await needsOnboarding() ? "/onboarding" : null);
            if (next && (await login())) navigate(next);
        } catch (error: unknown) {
            const detail = (error as { response?: { data?: { detail?: { code?: string } } } })?.response?.data?.detail;
            if (detail && typeof detail === 'object' && detail.code === 'registration_closed') {
                setClosed(true);
                setMessage(t("register.closedTitle"));
            } else if (error instanceof Error) {
                console.error("Ошибка регистрации:", error.message);
                setMessage(error.message);
            } else {
                setMessage(t("unknown", { ns: "errors" }));
            }
            setIsError(true);
        }
    };

    const roles: { id: Role; icon: React.ReactNode; label: string; desc: string }[] = [
        {
            id: "student",
            icon: <GraduationCap className="w-10 h-10" />,
            label: t("register.student"),
            desc: t("register.studentDesc"),
        },
        {
            id: "teacher",
            icon: <BookOpen className="w-10 h-10" />,
            label: t("register.teacher"),
            desc: t("register.teacherDesc"),
        },
    ];

    return (
        <div
            className="fixed inset-0 bg-white dark:bg-gray-900 flex items-center justify-center px-4 overflow-hidden transition-colors">
            {/* Декоративные математические символы */}
            <div className="absolute inset-0 pointer-events-none select-none">
                <span
                    className="absolute top-20 right-10 text-8xl text-gray-200/80 dark:text-slate-800/60 font-serif">∂</span>
                <span
                    className="absolute bottom-20 left-10 text-9xl text-gray-200/80 dark:text-slate-800/60 font-serif">∇</span>
                <span
                    className="absolute top-1/2 left-1/4 text-7xl text-gray-200/60 dark:text-slate-800/40 font-serif">∞</span>
            </div>

            <div className="w-full max-w-lg relative z-10">
                <div
                    className="bg-white dark:bg-slate-800 border-2 border-gray-100 dark:border-slate-700 rounded-3xl p-8 shadow-card-hover transition-colors">

                    {/* Заголовок */}
                    <div className="text-center mb-8">
                        {/* Тот же Чубзик, что в шапке: прилетает сюда, место в шапке пустеет. */}
                        <MascotAnchor
                            id="auth"
                            className="mx-auto mb-3 h-24 w-24"
                            scene={{ emotion: "excited", motion: "idle" }}
                            arrive={{ emotion: "excited", motion: "wave" }}
                            fallback={<Chubzik state="happy" size={96} label={t("mascotAlt")} />}
                        />
                        <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white transition-colors">
                            {t("register.title")}
                        </h1>
                        <p className="text-gray-500 dark:text-slate-400 text-sm mt-1 transition-colors">
                            {t("register.step", { step, total: 2 })}
                        </p>
                    </div>

                    {closed && (
                        <div role="status" data-testid="registration-closed" className="mb-6 rounded-2xl border-2 border-fox/30 bg-fox/10 px-4 py-3 text-center text-sm text-gray-800 dark:text-gray-100">
                            <p className="font-bold">{t("register.closedTitle")}</p>
                            <p className="mt-1">{t("register.closedBody")}</p>
                        </div>
                    )}

                    {/* Прогресс-бар */}
                    <div className="flex gap-2 mb-8">
                        {([1, 2] as const).map((s) => (
                            <div
                                key={s}
                                className={`h-2 flex-1 rounded-full transition-all duration-300 ${
                                    s <= step
                                        ? "brand-gradient"
                                        : "bg-gray-200 dark:bg-slate-700"
                                }`}
                            />
                        ))}
                    </div>

                    {/* Шаг 1 — Выбор роли */}
                    {step === 1 && (
                        <div>
                            <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-4 text-center transition-colors">
                                {t("register.chooseRole")}
                            </h2>
                            <div className="grid grid-cols-2 gap-4">
                                {roles.map((r) => (
                                    <button
                                        key={r.id}
                                        onClick={() => setRole(r.id)}
                                        disabled={r.id === "teacher" && !teacherOpen}
                                        className={`flex flex-col items-center gap-3 p-6 rounded-2xl border-2 transition-all hover:-translate-y-0.5 disabled:opacity-50 disabled:hover:translate-y-0 ${
                                            role === r.id
                                                ? "border-brand bg-brand/10 text-gray-900 dark:text-white shadow-card-hover"
                                                : "border-gray-200 dark:border-slate-700 hover:border-brand/40 dark:hover:border-brand/40 text-gray-500 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white"
                                        }`}
                                    >
                                        <div className={`transition-colors ${
                                            role === r.id
                                                ? "text-brand dark:text-brand-light"
                                                : "text-gray-400 dark:text-slate-400"
                                        }`}>
                                            {r.icon}
                                        </div>
                                        <span className="font-extrabold">{r.label}</span>
                                        <span
                                            className="text-xs text-gray-400 dark:text-slate-400 text-center leading-relaxed">
                                            {r.id === "teacher" && !teacherOpen ? t("register.teacherClosed") : r.desc}
                                        </span>
                                    </button>
                                ))}
                            </div>
                            <button
                                onClick={() => role && setStep(2)}
                                disabled={!role}
                                className="btn-3d w-full mt-6 bg-brand hover:bg-brand-dark border-brand-deep text-white text-base py-3 disabled:opacity-50 focus-visible:ring-brand-light"
                            >
                                {t("next", { ns: "common" })} <ArrowRight className="w-4 h-4"/>
                            </button>
                        </div>
                    )}

                    {/* Шаг 2 — Заполнение формы */}
                    {step === 2 && (
                        <form onSubmit={handleSubmit} className="space-y-4">
                            {message && (
                                <p className={`text-center text-sm font-semibold px-3 py-2 rounded-2xl border-2 transition-colors ${
                                    isError
                                        ? "text-cardinal dark:text-red-400 bg-cardinal/10 border-cardinal/20"
                                        : "text-feather-shade dark:text-feather bg-feather/10 border-feather/20"
                                }`}>
                                    {message}
                                </p>
                            )}

                            <div>
                                <label
                                    htmlFor="username"
                                    className="block text-sm font-bold text-gray-600 dark:text-slate-300 mb-1.5 transition-colors"
                                >
                                    {t("register.username")}
                                </label>
                                <input
                                    id="username"
                                    type="text"
                                    name="username"
                                    placeholder={t("register.username")}
                                    value={form.username}
                                    onChange={handleChange}
                                    required
                                    className="w-full bg-white dark:bg-gray-900/80 border-2 border-gray-200 dark:border-slate-600 focus:border-brand focus:ring-2 focus:ring-brand/20 rounded-2xl px-4 py-3 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 outline-none transition-colors"
                                />
                            </div>

                            <div>
                                <label
                                    htmlFor="email"
                                    className="block text-sm font-bold text-gray-600 dark:text-slate-300 mb-1.5 transition-colors"
                                >
                                    {t("email")}
                                </label>
                                <input
                                    id="email"
                                    type="email"
                                    name="email"
                                    placeholder={t("emailPlaceholder")}
                                    value={form.email}
                                    onChange={handleChange}
                                    required
                                    className="w-full bg-white dark:bg-gray-900/80 border-2 border-gray-200 dark:border-slate-600 focus:border-brand focus:ring-2 focus:ring-brand/20 rounded-2xl px-4 py-3 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 outline-none transition-colors"
                                />
                            </div>

                            <div>
                                <label
                                    htmlFor="password"
                                    className="block text-sm font-bold text-gray-600 dark:text-slate-300 mb-1.5 transition-colors"
                                >
                                    {t("password")}
                                </label>
                                <input
                                    id="password"
                                    type="password"
                                    name="password"
                                    placeholder={t("register.passwordPlaceholder")}
                                    value={form.password}
                                    onChange={handleChange}
                                    required
                                    className="w-full bg-gray-50 dark:bg-slate-900/80 border-2 border-gray-200 dark:border-slate-600 focus:border-brand focus:ring-2 focus:ring-brand/20 rounded-2xl px-4 py-3 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 outline-none transition-colors"
                                />
                            </div>

                            <div className="flex gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setStep(1)}
                                    className="btn-3d bg-white dark:bg-slate-700 hover:bg-gray-50 dark:hover:bg-slate-600 border-gray-200 dark:border-slate-600 text-gray-700 dark:text-white text-sm px-4 py-3 focus-visible:ring-gray-300"
                                >
                                    <ArrowLeft className="w-4 h-4"/> {t("back", { ns: "common" })}
                                </button>
                                <button
                                    type="submit"
                                    disabled={closed}
                                    className="btn-3d flex-1 disabled:opacity-50 disabled:cursor-not-allowed bg-brand hover:bg-brand-dark border-brand-deep text-white text-base py-3 focus-visible:ring-brand-light"
                                >
                                    {t("register.submit")}
                                </button>
                            </div>
                        </form>
                    )}

                    <p className="text-center text-gray-500 dark:text-slate-400 text-sm mt-6 transition-colors">
                        {t("register.haveAccount")}{" "}
                        <Link
                            to="/login"
                            className="font-bold text-brand dark:text-brand-light hover:underline transition-colors"
                        >
                            {t("register.toLogin")}
                        </Link>
                    </p>
                    <div className="mt-4 flex justify-center"><LanguageSelect testId="register-language" /></div>
                </div>
            </div>
        </div>
    );
}

export default Register;