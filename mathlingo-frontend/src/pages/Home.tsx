import { Link } from "react-router-dom";
import { Gamepad2, ClipboardCheck, Users, ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import Chubzik from "../components/mascot/Chubzik";
import HintDemo from "../components/landing/HintDemo";
import { MascotAnchor } from "../features/mascot/journey/MascotJourney";
import { useFeatures } from "../features/flags/FeaturesContext";

// Только то, что реально работает в приложении (UI-12, UI-18, UI-24).
const FEATURES = [
    { key: "games", icon: Gamepad2, to: "/games", color: "bg-brand" },
    { key: "exam", icon: ClipboardCheck, to: "/exam", color: "bg-macaw" },
    { key: "tutors", icon: Users, to: "/tutors", color: "bg-feather" },
] as const;

const STEPS = [
    { key: "s1", n: "1", color: "bg-feather" },
    { key: "s2", n: "2", color: "bg-macaw" },
    { key: "s3", n: "3", color: "bg-fox" },
] as const;

// Чубзик на лендинге — один персонаж, который путешествует по секциям
// (features/mascot/journey): hero → демо → возможности → призыв → шапка.
// Здесь только места для него; рисует и перемещает его слой путешествия.

function Home() {
    const { t } = useTranslation("landing");
    const { isOn } = useFeatures();

    return (
        <div className="min-h-screen bg-white dark:bg-slate-900 transition-colors">

            {/* Hero */}
            <section className="relative z-10 max-w-6xl mx-auto px-6 sm:px-8 pt-28 pb-16">
                <div className="grid lg:grid-cols-2 items-center gap-10 lg:gap-8">
                    <div className="text-center lg:text-left order-2 lg:order-1">
                        <h1 className="text-4xl sm:text-5xl lg:text-5xl xl:text-[3.25rem] font-extrabold mb-5 leading-[1.1] break-words hyphens-auto">
                            <span className="text-brand dark:text-brand-light">MathLingo</span>
                            <br />
                            <span className="text-gray-900 dark:text-white">{t("hero.title")}</span>
                        </h1>

                        <p className="text-lg text-gray-600 dark:text-slate-300 max-w-xl mx-auto lg:mx-0 mb-8 leading-relaxed">
                            {t("hero.text")}
                        </p>

                        <div className="flex items-center justify-center lg:justify-start gap-3 flex-wrap">
                            <Link
                                to="/register"
                                className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-lg px-8 py-3.5 focus-visible:ring-brand-light"
                            >
                                {t("hero.start")} <ArrowRight className="w-5 h-5" aria-hidden="true" />
                            </Link>
                            <Link
                                to="/login"
                                className="btn-3d bg-white dark:bg-slate-800 hover:bg-gray-50 dark:hover:bg-slate-700 border-gray-200 dark:border-slate-700 text-gray-700 dark:text-white text-lg px-8 py-3.5 focus-visible:ring-gray-300"
                            >
                                {t("hero.haveAccount")}
                            </Link>
                        </div>
                    </div>

                    {/* Чубзик с репликой — поддерживает заголовок, а не спорит с ним.
                        Размер зафиксирован: анимация не сдвигает раскладку. */}
                    <div className="order-1 lg:order-2 flex flex-col items-center">
                        <div className="relative pt-10">
                            <div className="absolute top-0 left-1/2 -translate-x-1/2 lg:left-auto lg:right-0 lg:translate-x-0 bg-white dark:bg-slate-800 border-2 border-gray-100 dark:border-slate-700 rounded-2xl px-4 py-2 shadow-card whitespace-nowrap z-10">
                                <span className="text-sm font-bold text-gray-700 dark:text-slate-200">{t("hero.greeting")}</span>
                                <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 bg-white dark:bg-slate-800 border-b-2 border-r-2 border-gray-100 dark:border-slate-700 rotate-45" />
                            </div>
                            <MascotAnchor
                                id="hero"
                                className="w-56 h-56 sm:w-72 sm:h-72"
                                scene={{ emotion: "happy", motion: "idle" }}
                                arrive={{ emotion: "happy", motion: "wave" }}
                                fallback={<Chubzik emotion="happy" size={288} className="w-full h-full" />}
                            />
                        </div>
                    </div>
                </div>
            </section>

            {/* Демонстрация: подсказки Чубзика в настоящем упражнении */}
            <HintDemo />

            {/* Features */}
            <section className="relative z-10 bg-gray-50 dark:bg-slate-800/30 py-20 transition-colors">
                <div className="max-w-6xl mx-auto px-6 sm:px-8">
                    <MascotAnchor
                        id="features"
                        className="mx-auto mb-4 w-24 h-24"
                        scene={{ emotion: "focused", motion: "type", activity: "laptop" }}
                        arrive={{ emotion: "excited", motion: "discovery" }}
                        fallback={<Chubzik emotion="focused" motion="type" size={96} decorative className="w-full h-full" />}
                    />
                    <h2 className="text-3xl font-extrabold text-center text-gray-900 dark:text-white mb-3">
                        {t("features.title")}
                    </h2>
                    <p className="text-gray-600 dark:text-slate-300 text-center mb-12">
                        {t("features.subtitle")}
                    </p>
                    <div className="grid md:grid-cols-3 gap-6">
                        {/* Карточка целиком — ссылка (UI-28). */}
                        {FEATURES.filter((f) => f.key !== "tutors" || isOn("tutors")).map((f) => (
                            <Link
                                key={f.key}
                                to={f.to}
                                className="card-interactive p-6 block focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-light"
                            >
                                <div className={`inline-flex p-3.5 rounded-2xl ${f.color} mb-4`}>
                                    <f.icon className="w-7 h-7 text-white" aria-hidden="true" />
                                </div>
                                <h3 className="text-lg font-extrabold text-gray-900 dark:text-white mb-2">
                                    {t(`features.${f.key}.title`)}
                                </h3>
                                <p className="text-gray-600 dark:text-slate-300 text-sm leading-relaxed">
                                    {t(`features.${f.key}.desc`)}
                                </p>
                            </Link>
                        ))}
                    </div>
                </div>
            </section>

            {/* How it works */}
            <section className="relative z-10 max-w-4xl mx-auto px-6 sm:px-8 py-20">
                <h2 className="text-3xl font-extrabold text-center text-gray-900 dark:text-white mb-3">
                    {t("steps.title")}
                </h2>
                <p className="text-gray-600 dark:text-slate-300 text-center mb-12">
                    {t("steps.subtitle")}
                </p>
                <div className="grid md:grid-cols-3 gap-8">
                    {STEPS.map((item) => (
                        <div key={item.key} className="text-center">
                            <div className={`inline-flex items-center justify-center w-14 h-14 rounded-2xl ${item.color} text-white text-2xl font-extrabold mb-4 shadow-card`}>
                                {item.n}
                            </div>
                            <h3 className="text-lg font-extrabold text-gray-900 dark:text-white mb-2">
                                {t(`steps.${item.key}.title`)}
                            </h3>
                            <p className="text-gray-600 dark:text-slate-300 text-sm leading-relaxed">
                                {t(`steps.${item.key}.desc`)}
                            </p>
                        </div>
                    ))}
                </div>
            </section>

            {/* CTA */}
            <section className="relative z-10 max-w-4xl mx-auto px-6 sm:px-8 pb-16">
                <div className="relative overflow-hidden bg-brand rounded-3xl p-10 text-center">
                    <MascotAnchor
                        id="cta"
                        className="pointer-events-none absolute right-4 bottom-4 w-28 h-28 hidden md:block"
                        scene={{ emotion: "smiling", motion: "idle" }}
                        arrive={{ emotion: "encouraging", motion: "point" }}
                        fallback={<Chubzik emotion="smiling" size={112} decorative className="w-full h-full" />}
                    />
                    <h2 className="text-2xl font-extrabold text-white mb-3">
                        {t("cta.title")}
                    </h2>
                    <p className="text-white mb-6">
                        {t("cta.text")}
                    </p>
                    <Link
                        to="/register"
                        className="btn-3d bg-white hover:bg-gray-50 border-gray-200 text-indigo-600 text-lg px-8 py-3.5 focus-visible:ring-white"
                    >
                        {t("cta.button")} <ArrowRight className="w-5 h-5" aria-hidden="true" />
                    </Link>
                </div>
            </section>
        </div>
    );
}

export default Home;
