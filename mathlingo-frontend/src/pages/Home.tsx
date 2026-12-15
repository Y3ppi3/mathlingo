import { Link } from "react-router-dom";
import { Gamepad2, ClipboardCheck, Users, ArrowRight } from "lucide-react";
import mascot from "../assets/logo.png";

interface Feature {
    icon: React.ReactNode;
    title: string;
    desc: string;
    to: string;
    color: string;
}

interface Step {
    step: string;
    title: string;
    desc: string;
    color: string;
}

// Только то, что реально работает в приложении. Раньше первой строкой стояло
// «ИИ придумывает уникальные задачи», хотя генерация заданий подключена к
// заглушке и ученику недоступна (UI-12, UI-18, UI-24).
const features: Feature[] = [
    {
        icon: <Gamepad2 className="w-7 h-7 text-white" aria-hidden="true" />,
        title: "25 игр по математике",
        desc: "Уравнения, числовая прямая, производные, интегралы, ряды и линейная алгебра. Каталог фильтруется по уровню: школа, вуз, продвинутый.",
        to: "/games",
        color: "bg-brand",
    },
    {
        icon: <ClipboardCheck className="w-7 h-7 text-white" aria-hidden="true" />,
        title: "Тренажёр экзамена",
        desc: "Задания ЕГЭ и ОГЭ по номерам и карта прогресса: видно, какие номера уже получаются, а какие нет.",
        to: "/exam",
        color: "bg-macaw",
    },
    {
        icon: <Users className="w-7 h-7 text-white" aria-hidden="true" />,
        title: "Репетиторы",
        desc: "Можно найти репетитора на платформе. Он видит твой прогресс, даёт задания и назначает занятия.",
        to: "/tutors",
        color: "bg-feather",
    },
];

const steps: Step[] = [
    { step: "1", title: "Создай аккаунт", desc: "Зарегистрируйся и настрой профиль под свои цели.", color: "bg-feather" },
    { step: "2", title: "Выбери уровень", desc: "Школа, вуз или продвинутый: от этого зависит, какие игры ты увидишь.", color: "bg-macaw" },
    { step: "3", title: "Играй и разбирай ошибки", desc: "За неверный ход игра показывает, где проходила граница и почему.", color: "bg-fox" },
];

function Home() {
    return (
        <div className="min-h-screen bg-white dark:bg-slate-900 transition-colors">

            {/* Hero */}
            <section className="relative z-10 max-w-6xl mx-auto px-6 sm:px-8 pt-28 pb-16">
                <div className="grid lg:grid-cols-2 items-center gap-10 lg:gap-8">
                    {/* Текст */}
                    <div className="text-center lg:text-left order-2 lg:order-1">
                        <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold mb-5 leading-[1.1]">
                            <span className="text-brand dark:text-brand-light">MathLingo</span>
                            <br />
                            <span className="text-gray-900 dark:text-white">математика в интерактивных играх</span>
                        </h1>

                        <p className="text-lg text-gray-600 dark:text-slate-300 max-w-xl mx-auto lg:mx-0 mb-8 leading-relaxed">
                            Каждая игра построена вокруг одной идеи: предела, производной, интеграла,
                            ранга матрицы. Ошибка здесь не отнимает жизни. Игра показывает разбор.
                        </p>

                        <div className="flex items-center justify-center lg:justify-start gap-3 flex-wrap">
                            <Link
                                to="/register"
                                className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-lg px-8 py-3.5 focus-visible:ring-brand-light"
                            >
                                Начать бесплатно <ArrowRight className="w-5 h-5" aria-hidden="true" />
                            </Link>
                            <Link
                                to="/login"
                                className="btn-3d bg-white dark:bg-slate-800 hover:bg-gray-50 dark:hover:bg-slate-700 border-gray-200 dark:border-slate-700 text-gray-700 dark:text-white text-lg px-8 py-3.5 focus-visible:ring-gray-300"
                            >
                                У меня есть аккаунт
                            </Link>
                        </div>
                    </div>

                    {/* Маскот с репликой */}
                    <div className="order-1 lg:order-2 flex flex-col items-center">
                        <div className="relative">
                            {/* Реплика */}
                            <div className="absolute -top-4 left-1/2 -translate-x-1/2 lg:left-auto lg:right-0 lg:translate-x-0 bg-white dark:bg-slate-800 border-2 border-gray-100 dark:border-slate-700 rounded-2xl px-4 py-2 shadow-card whitespace-nowrap z-10">
                                <span className="text-sm font-bold text-gray-700 dark:text-slate-200">Привет! Порешаем? 🐾</span>
                                <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 bg-white dark:bg-slate-800 border-b-2 border-r-2 border-gray-100 dark:border-slate-700 rotate-45" />
                            </div>
                            <img
                                src={mascot}
                                alt="Маскот MathLingo"
                                className="relative w-56 h-56 sm:w-72 sm:h-72 object-contain animate-bob"
                            />
                        </div>
                    </div>
                </div>
            </section>

            {/* Features */}
            <section className="relative z-10 bg-gray-50 dark:bg-slate-800/30 py-20 transition-colors">
                <div className="max-w-6xl mx-auto px-6 sm:px-8">
                    <h2 className="text-3xl font-extrabold text-center text-gray-900 dark:text-white mb-3">
                        Что внутри
                    </h2>
                    <p className="text-gray-600 dark:text-slate-300 text-center mb-12">
                        Три раздела, которые уже работают
                    </p>
                    <div className="grid md:grid-cols-3 gap-6">
                        {/* Карточка целиком — ссылка: hover-эффект теперь значит
                            «сюда можно нажать», а не просто украшение (UI-28). */}
                        {features.map((f) => (
                            <Link
                                key={f.title}
                                to={f.to}
                                className="card-interactive p-6 block focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-light"
                            >
                                <div className={`inline-flex p-3.5 rounded-2xl ${f.color} mb-4`}>
                                    {f.icon}
                                </div>
                                <h3 className="text-lg font-extrabold text-gray-900 dark:text-white mb-2">
                                    {f.title}
                                </h3>
                                <p className="text-gray-600 dark:text-slate-300 text-sm leading-relaxed">
                                    {f.desc}
                                </p>
                            </Link>
                        ))}
                    </div>
                </div>
            </section>

            {/* How it works */}
            <section className="relative z-10 max-w-4xl mx-auto px-6 sm:px-8 py-20">
                <h2 className="text-3xl font-extrabold text-center text-gray-900 dark:text-white mb-3">
                    Как это работает
                </h2>
                <p className="text-gray-600 dark:text-slate-300 text-center mb-12">
                    Три шага
                </p>
                <div className="grid md:grid-cols-3 gap-8">
                    {steps.map((item) => (
                        <div key={item.step} className="text-center">
                            <div className={`inline-flex items-center justify-center w-14 h-14 rounded-2xl ${item.color} text-white text-2xl font-extrabold mb-4 shadow-card`}>
                                {item.step}
                            </div>
                            <h3 className="text-lg font-extrabold text-gray-900 dark:text-white mb-2">
                                {item.title}
                            </h3>
                            <p className="text-gray-600 dark:text-slate-300 text-sm leading-relaxed">
                                {item.desc}
                            </p>
                        </div>
                    ))}
                </div>
            </section>

            {/* CTA Banner */}
            <section className="relative z-10 max-w-4xl mx-auto px-6 sm:px-8 pb-16">
                <div className="relative overflow-hidden bg-brand rounded-3xl p-10 text-center">
                    <img src={mascot} alt="" className="absolute -right-6 -bottom-6 w-32 h-32 object-contain opacity-30 select-none pointer-events-none" />
                    <h2 className="text-2xl font-extrabold text-white mb-3">
                        Готов начать?
                    </h2>
                    <p className="text-white mb-6">
                        Регистрация бесплатная, прогресс сохраняется в профиле
                    </p>
                    <Link
                        to="/register"
                        className="btn-3d bg-white hover:bg-gray-50 border-gray-200 text-indigo-600 text-lg px-8 py-3.5 focus-visible:ring-white"
                    >
                        Зарегистрироваться <ArrowRight className="w-5 h-5" aria-hidden="true" />
                    </Link>
                </div>
            </section>

            {/* Footer */}
            <footer className="relative z-10 border-t-2 border-gray-100 dark:border-slate-800 py-8 text-center transition-colors">
                <div className="flex items-center justify-center gap-2 mb-2">
                    <img src={mascot} alt="" className="w-6 h-6 object-contain" />
                    <span className="font-extrabold text-gray-900 dark:text-white">MathLingo</span>
                </div>
                <p className="text-gray-500 dark:text-slate-400 text-sm">
                    Учи математику бесплатно, тепло и в своём темпе
                </p>
            </footer>

        </div>
    );
}

export default Home;
