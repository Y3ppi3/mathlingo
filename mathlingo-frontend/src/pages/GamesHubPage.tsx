// src/pages/GamesHubPage.tsx
//
// Единый каталог игр (заменил разрозненные точки входа: матричные жили на
// /games, тематические — только через карту предмета, вход — во всплывающем
// меню). Теперь всё в одном месте: игры сгруппированы по категориям и
// отфильтрованы под учебный уровень ученика (Школьник/Студент/Продвинутый) с
// тумблером «показать все». Источник списка — бэкенд-каталог (game_catalog.py).
// Тон спокойный, без давления (project_vision_design).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import {
    getAssessmentStatus, getGameCatalog, getMyLevel, setMyLevel,
    type AssessmentStatus, type GameCatalogEntry, type LearnerLevel,
} from '../api/studentApi';
import { guideOf } from '../games/guide';
import { useTranslation } from 'react-i18next';
import MyLearning from '../components/learning/MyLearning';
import { buildGameLink } from '../utils/gameLink';
import { useFeatures } from '../features/flags/FeaturesContext';
import {
    FROM_CATALOG_STATE, isReturnFromGame, readCatalogSnapshot, saveCatalogSnapshot, type CatalogSnapshot,
} from '../utils/catalogReturn';

const LEVELS: Array<{ id: LearnerLevel; label: string; hint: string }> = [
    { id: 'school', label: 'Школьник', hint: 'Школьная программа' },
    { id: 'student', label: 'Студент', hint: 'Вуз: анализ, линейная алгебра' },
    { id: 'advanced', label: 'Продвинутый', hint: 'Углублённо и олимпиадно' },
];
const LEVEL_LABEL: Record<string, string> = Object.fromEntries(LEVELS.map((l) => [l.id, l.label]));
const isLevel = (v: string | null | undefined): v is LearnerLevel => LEVELS.some((l) => l.id === v);


// Тематические игры (анализ) не привязаны жёстко к предмету — движок грузит
// игру по gameId. Ищем подходящий предмет по названию, иначе берём первый:
// standalone-игры (пределы/ряды/наклон) subjectId всё равно игнорируют.
const QuizNudge = ({ status, onGo }: { status: AssessmentStatus; onGo: (t: 'pre' | 'post') => void }) => {
    const quizType: 'pre' | 'post' | null =
        !status.pre_taken ? 'pre' : !status.post_taken ? 'post' : null;
    if (quizType === null) return null;
    const isPre = quizType === 'pre';
    return (
        <div className="mb-6 flex items-center justify-between gap-4 p-4 rounded-3xl border-2 border-indigo-100 dark:border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-500/5">
            <div className="text-sm text-gray-700 dark:text-gray-200">
                <span className="font-extrabold">{isPre ? '🧠 Замер перед игрой' : '🧠 Итоговый замер'}</span>{' '}
                <span className="text-gray-500 dark:text-gray-400">
                    {isPre ? '— 6 коротких вопросов, по желанию.' : '— поиграл? Сравни с началом.'}
                </span>
            </div>
            <button
                type="button"
                onClick={() => onGo(quizType)}
                className="btn-3d shrink-0 bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-4 py-2 focus-visible:ring-brand-light"
            >
                {isPre ? 'Пройти' : 'Пройти итог'}
            </button>
        </div>
    );
};

const GamesHubPage = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const navType = useNavigationType();
    const { isOn } = useFeatures();
    const { t } = useTranslation('learning');

    // Куда встать при входе — решается один раз: «Ко всем играм» из выбранной
    // игры и «Назад» браузера на эту же запись истории — восстановить позицию
    // карточки и фильтры; любой другой переход (дашборд, навбар) — сверху.
    const [restore] = useState<CatalogSnapshot | null>(() => {
        const snap = readCatalogSnapshot();
        if (isReturnFromGame(location.state, snap)) return snap;
        if (navType === 'POP' && snap && snap.entryKey === location.key) return snap;
        return null;
    });

    const [catalog, setCatalog] = useState<GameCatalogEntry[]>([]);
    // Каталог не загрузился — это сбой, а не «игр нет»: говорим честно.
    const [catalogFailed, setCatalogFailed] = useState(false);
    const [level, setLevel] = useState<LearnerLevel | null>(null);
    const [quizStatus, setQuizStatus] = useState<AssessmentStatus | null>(null);
    const [showAll, setShowAll] = useState(() => restore?.showAll ?? false);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        Promise.all([
            getGameCatalog().catch(() => null),
            getMyLevel().catch(() => null),
        ]).then(([cat, lvl]) => {
            setCatalog(cat ?? []);
            setCatalogFailed(cat === null);
            // Возврат: фильтр уровня — как был при уходе (выбор мог не успеть сохраниться).
            setLevel(isLevel(restore?.level) ? restore.level : lvl);
            setLoading(false);
        });
        getAssessmentStatus().then(setQuizStatus).catch(() => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Обычный вход — каталог сверху. SPA-переход сам прокрутку не сбрасывает,
    // и с прокрученного дашборда каталог открывался с середины.
    useLayoutEffect(() => {
        if (!restore && navType !== 'POP') window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Возврат: выбранная карточка — там же на экране, где была при щелчке.
    // Над сеткой догружаются блоки («Мои занятия», замер) и сдвигают её —
    // выравниваем заново при каждом изменении высоты, пока ученик сам не
    // начал листать (или 2,5 с).
    useLayoutEffect(() => {
        if (!restore || loading) return;
        const card = restore.gameId
            ? document.querySelector<HTMLElement>(`[data-game-card="${CSS.escape(restore.gameId)}"]`)
            : null;
        const align = () => {
            const top = card && card.isConnected && restore.cardTop !== null
                ? card.getBoundingClientRect().top + window.scrollY - restore.cardTop
                : restore.scrollY;
            window.scrollTo({ top: Math.max(0, top), left: 0, behavior: 'instant' });
        };
        align();
        card?.focus({ preventScroll: true });
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(align) : null;
        ro?.observe(document.body);
        const stopEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
        const stop = () => {
            ro?.disconnect();
            window.clearTimeout(timer);
            stopEvents.forEach((e) => window.removeEventListener(e, stop, true));
        };
        const timer = window.setTimeout(stop, 2500);
        stopEvents.forEach((e) => window.addEventListener(e, stop, { capture: true, passive: true }));
        return stop;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loading]);

    // Снимок для возврата: последняя прокрутка, фильтры и карточка, с которой ушли в игру.
    const filtersRef = useRef({ showAll, level });
    useEffect(() => { filtersRef.current = { showAll, level }; }, [showAll, level]);
    const launchedRef = useRef<{ gameId: string; cardTop: number } | null>(null);
    useEffect(() => {
        let y = window.scrollY;
        const onScroll = () => { y = window.scrollY; };
        window.addEventListener('scroll', onScroll, { passive: true });
        const entryKey = location.key;
        return () => {
            window.removeEventListener('scroll', onScroll);
            saveCatalogSnapshot({
                entryKey, scrollY: y, ...filtersRef.current,
                gameId: launchedRef.current?.gameId ?? null,
                cardTop: launchedRef.current?.cardTop ?? null,
            });
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const chooseLevel = useCallback(async (lvl: LearnerLevel) => {
        setLevel(lvl);           // оптимистично
        setShowAll(false);
        try {
            await setMyLevel(lvl);
        } catch {
            /* уровень не сохранился — не критично для просмотра каталога */
        }
    }, []);

    const launch = useCallback((entry: GameCatalogEntry, card: HTMLElement) => {
        launchedRef.current = { gameId: entry.id, cardTop: card.getBoundingClientRect().top };
        navigate(buildGameLink(entry), { state: FROM_CATALOG_STATE });
    }, [navigate]);

    const visible = useMemo(() => {
        if (!level || showAll) return catalog;
        return catalog.filter((e) => e.levels.includes(level));
    }, [catalog, level, showAll]);

    const grouped = useMemo(() => {
        const map = new Map<string, GameCatalogEntry[]>();
        for (const e of visible) {
            if (!map.has(e.category)) map.set(e.category, []);
            map.get(e.category)!.push(e);
        }
        return [...map.entries()];
    }, [visible]);

    const hiddenByLevel = level !== null && !showAll && visible.length < catalog.length;

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-4xl mx-auto px-4 py-10 mt-16">
                <header className="mb-6 flex items-start justify-between gap-4 flex-wrap">
                    <div>
                        <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                            <span className="text-3xl" aria-hidden="true">🎮</span> Игры
                        </h1>
                        <p className="mt-2 text-gray-500 dark:text-gray-400">
                            Все игры в одном месте. Выбирай любую — прогресс и звёзды копятся.
                        </p>
                    </div>
                    {isOn('leaderboard') && <button
                        type="button"
                        onClick={() => navigate('/games/leaderboard')}
                        className="btn-3d shrink-0 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm px-4 py-2 focus-visible:ring-gray-300"
                    >
                        🏆 Лидерборд
                    </button>}
                </header>

                {quizStatus && <QuizNudge status={quizStatus} onGo={(t) => navigate(`/games/quiz/${t}`)} />}

                {/* Выбор уровня */}
                {level === null ? (
                    <div className="mb-6 p-5 rounded-3xl border-2 border-indigo-100 dark:border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-500/5">
                        <div className="text-base font-extrabold text-gray-900 dark:text-white">Какой у тебя уровень?</div>
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                            Подберём игры под тебя. Всегда можно сменить или посмотреть все.
                        </p>
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            {LEVELS.map((l) => (
                                <button
                                    key={l.id}
                                    type="button"
                                    onClick={() => chooseLevel(l.id)}
                                    className="text-left p-3.5 rounded-2xl border-2 border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 hover:-translate-y-0.5 hover:border-indigo-300 dark:hover:border-indigo-500/50 hover:shadow-card-hover transition-all"
                                >
                                    <div className="text-sm font-extrabold text-gray-900 dark:text-white">{l.label}</div>
                                    <div className="text-xs text-gray-400 dark:text-gray-500">{l.hint}</div>
                                </button>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="mb-6 flex items-center gap-2 flex-wrap text-sm">
                        <span className="text-gray-500 dark:text-gray-400 font-bold">Уровень:</span>
                        {LEVELS.map((l) => (
                            <button
                                key={l.id}
                                type="button"
                                onClick={() => chooseLevel(l.id)}
                                className={`px-3.5 h-9 rounded-full border-2 font-bold transition-colors ${
                                    level === l.id
                                        ? 'border-indigo-300 dark:border-indigo-500/50 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                                        : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-gray-300'
                                }`}
                            >
                                {l.label}
                            </button>
                        ))}
                        <button
                            type="button"
                            onClick={() => setShowAll((v) => !v)}
                            className="ml-auto text-xs text-gray-500 dark:text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                        >
                            {showAll ? 'Показать под уровень' : 'Показать все игры'}
                        </button>
                    </div>
                )}

                <MyLearning />

                {loading ? (
                    <div className="text-sm text-gray-400 dark:text-gray-500">Загрузка...</div>
                ) : catalogFailed ? (
                    <div className="card-soft p-8 text-center" role="alert">
                        <p className="text-gray-600 dark:text-gray-300">{t('hub.catalogFailed')}</p>
                        <button type="button" onClick={() => window.location.reload()}
                                className="btn-3d mt-4 bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-4 py-2 focus-visible:ring-brand-light">
                            {t('hub.retry')}
                        </button>
                    </div>
                ) : grouped.length === 0 ? (
                    <div className="card-soft p-8 text-center">
                        <p className="text-gray-500 dark:text-gray-400">
                            Для уровня «{level ? LEVEL_LABEL[level] : ''}» игр пока нет — скоро добавим.
                        </p>
                        <button
                            type="button"
                            onClick={() => setShowAll(true)}
                            className="btn-3d mt-4 bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-4 py-2 focus-visible:ring-brand-light"
                        >
                            Показать все игры
                        </button>
                    </div>
                ) : (
                    <div className="space-y-8">
                        {grouped.map(([category, games]) => (
                            <section key={category}>
                                <h2 className="mb-3 text-sm font-extrabold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                                    {category}
                                </h2>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {games.map((game) => (
                                        <button
                                            key={game.id}
                                            type="button"
                                            data-game-card={game.id}
                                            onClick={(e) => launch(game, e.currentTarget)}
                                            className="card-interactive text-left p-5 group"
                                        >
                                            <div className="flex items-start gap-3.5">
                                                <span className="flex-shrink-0 w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-50 to-violet-100 dark:from-indigo-500/15 dark:to-violet-500/15 flex items-center justify-center text-3xl group-hover:scale-110 group-hover:-rotate-3 transition-transform" aria-hidden="true">{game.icon}</span>
                                                <div>
                                                    <h3 className="text-base font-extrabold text-gray-900 dark:text-white">{game.title}</h3>
                                                    <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{game.description}</p>
                                                    {/* Тема курса, а не механика: по описанию не всегда видно,
                                                        какую математику игра тренирует. */}
                                                    {guideOf(game.id)?.concept && (
                                                        <p className="mt-2 text-xs font-medium text-brand dark:text-brand-light">
                                                            📐 {guideOf(game.id)!.concept}
                                                        </p>
                                                    )}
                                                </div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </section>
                        ))}

                        {hiddenByLevel && (
                            <p className="text-center text-xs text-gray-500 dark:text-gray-400">
                                Часть игр скрыта под твой уровень.{' '}
                                <button type="button" onClick={() => setShowAll(true)} className="text-indigo-600 dark:text-indigo-400 hover:underline">
                                    Показать все
                                </button>
                            </p>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default GamesHubPage;
