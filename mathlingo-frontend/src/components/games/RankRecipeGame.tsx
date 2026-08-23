// src/components/games/RankRecipeGame.tsx
//
// UI игры «Рецепт ранга». Игрок бросает ингредиенты-векторы в котёл; шкала
// показывает ранг набора. Ингредиент принимается, только если добавляет
// новое направление, — иначе получает разбор «почему» и остаётся в
// инвентаре помеченным.
//
// Подача вектора (открытый вопрос №1 роадмапа): по умолчанию — «вкусы»
// полосками, по тумблеру — сырые числа. Тумблер заодно работает как
// accessibility-опция: полоски читать не всем удобно.
//
// Вся математика — в чистом движке src/games/rankRecipe и общем
// src/games/matrix. Компонент не ходит в API сам.
import { useMemo, useRef, useState } from 'react';
import { axesFor, type FlavorAxis } from '../../games/rankRecipe/flavors';
import type { Ingredient, RankLevel } from '../../games/rankRecipe/generator';
import {
    addIngredient, createCauldron, isUsed, removeLast, starsForBrew,
    type CauldronState,
} from '../../games/rankRecipe/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';

export interface RecipeRunResult {
    stars: 1 | 2 | 3;
    misses: number;
    picks: number;
    timeMs: number;
}

interface RankRecipeGameProps {
    level: RankLevel;
    bestStars?: number;
    hasNextLevel?: boolean;
    onPick?: (accepted: boolean) => void;
    onComplete?: (result: RecipeRunResult) => void;
    onExit?: (finished: boolean) => void;
    onNextLevel?: () => void;
    onRestart?: () => void;
}

// Вводный экран показываем один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

// Полные имена классов, а не `bg-${tone}`: Tailwind собирает CSS сканированием
// исходников и динамически склеенное имя в сборку не попадёт.
const TONE_BAR: Record<FlavorAxis['tone'], string> = {
    brand: 'bg-brand',
    feather: 'bg-feather',
    macaw: 'bg-macaw',
    bee: 'bg-bee',
};

const starRow = (stars: number) => `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

const RankRecipeGame = ({
    level, bestStars, hasNextLevel, onPick, onComplete, onExit, onNextLevel, onRestart,
}: RankRecipeGameProps) => {
    const [state, setState] = useState<CauldronState>(() => createCauldron(level));
    const [showNumbers, setShowNumbers] = useState(false);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const startRef = useRef<number>(Date.now());
    const reportedRef = useRef(false);
    // Рекорд на момент входа: сохранение результата обновляет bestStars ещё до
    // отрисовки итога, и сравнение с живым значением всегда было бы ложным.
    const bestAtStart = useRef(bestStars ?? 0);

    const axes = useMemo(() => axesFor(level.dimension), [level.dimension]);
    // Масштаб полосок общий на уровень: иначе слабый ингредиент с самой
    // длинной собственной полоской выглядел бы сильнее сильного.
    const scale = useMemo(
        () => Math.max(1, ...level.ingredients.flatMap((i) => i.vector)),
        [level.ingredients],
    );

    const done = state.status === 'done';

    const report = (next: CauldronState) => {
        if (next.status !== 'done' || reportedRef.current) return;
        reportedRef.current = true;
        onComplete?.({
            stars: starsForBrew(next),
            misses: next.misses,
            picks: next.added.length,
            timeMs: Date.now() - startRef.current,
        });
    };

    const handlePick = (ingredient: Ingredient) => {
        if (done || isUsed(state, ingredient.id)) return;
        const next = addIngredient(state, ingredient);
        if (next === state) return;
        setState(next);
        onPick?.(next.lastEvent?.kind === 'accepted');
        report(next);
    };

    const handleRestart = () => {
        reportedRef.current = false;
        startRef.current = Date.now();
        bestAtStart.current = bestStars ?? 0;
        setState(createCauldron(level));
        onRestart?.();
    };

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startRef.current = Date.now(); // не штрафуем время за чтение правил
    };

    /** Вкусовой профиль ингредиента: подпись оси + полоска, плюс числа по тумблеру. */
    const FlavorProfile = ({ vector, compact = false }: { vector: number[]; compact?: boolean }) => (
        <div className={compact ? 'space-y-0.5' : 'space-y-1'}>
            {showNumbers && (
                <div className="font-mono text-xs font-bold text-gray-500 dark:text-gray-400 tabular-nums">
                    ({vector.join(', ')})
                </div>
            )}
            {axes.map((axis, i) => (
                <div key={axis.key} className="flex items-center gap-2">
                    <span className="w-16 shrink-0 text-[11px] text-gray-400 dark:text-gray-500">{axis.label}</span>
                    <span className="relative h-2 flex-1 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                        <span
                            className={`absolute inset-y-0 left-0 rounded-full ${TONE_BAR[axis.tone]}`}
                            style={{ width: `${(vector[i] / scale) * 100}%` }}
                        />
                    </span>
                </div>
            ))}
        </div>
    );

    // — Вводный экран —
    if (showIntro) {
        return (
            <div className="card-soft p-6 sm:p-8">
                <div className="brand-icon-badge mb-4">⚗️</div>
                <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white">Рецепт ранга</h2>
                <p className="mt-2 text-gray-600 dark:text-gray-300">
                    У каждого ингредиента свой вкусовой профиль. Зелье готово, когда в котле
                    собраны ингредиенты, дающие все грани вкуса — ни одной лишней.
                </p>

                <ul className="mt-5 space-y-3 text-sm text-gray-700 dark:text-gray-300">
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">🎯</span>
                        <span>
                            <b>Нужна новая суть.</b> Ингредиент принимается, только если добавляет
                            вкус, которого набор ещё не даёт ни в какой пропорции.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">🩶</span>
                        <span>
                            <b>Смесь уже имеющегося не считается.</b> Если ингредиент — просто
                            смесь того, что в котле, он не добавит ничего нового. Игра покажет,
                            из чего именно он складывается.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">👀</span>
                        <span>
                            <b>Внешность обманчива.</b> Похожие профили бывают у совершенно
                            разных ингредиентов — и наоборот. Тумблер «показать векторы»
                            открывает точные числа.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">⭐</span>
                        <span>
                            <b>Идеальный рецепт</b> — собрать зелье без единой осечки. Провала нет:
                            зелье получится в любом случае, три звезды — за точность.
                        </span>
                    </li>
                </ul>

                {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                <div className="mt-4">
                    <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                    <FirstMoveSteps gameId="rank_recipe" />
                </div>

                <TeachesNote gameId="rank_recipe" />

                <button
                    type="button"
                    onClick={dismissIntro}
                    className="btn-3d mt-6 w-full bg-feather hover:brightness-105 border-feather-shade text-white focus-visible:ring-feather-light"
                >
                    Понятно, к котлу
                </button>
            </div>
        );
    }

    return (
        <div className="space-y-5">
            {/* «?» возвращает правила. Интро у этой игры — отдельный экран, а не
                модалка поверх поля, поэтому без кнопки прочитать его второй раз
                было негде: закрыл — и всё. */}
            <div className="flex justify-end -mb-2">
                <button
                    type="button"
                    onClick={() => setShowIntro(true)}
                    aria-label="Как играть"
                    title="Как играть"
                    className="w-8 h-8 rounded-full border border-gray-200 dark:border-gray-700 text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand hover:border-brand transition-colors"
                >
                    ?
                </button>
            </div>
            <FirstMoveHint gameId="rank_recipe" />
            {/* — Шапка: рецепт, шкала ранга, осечки — */}
            <div className="card-soft p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                            Тир {level.tier} · {level.recipeName}
                        </div>
                        <h2 className="text-xl font-extrabold text-gray-900 dark:text-white">{level.title}</h2>
                    </div>
                    <div className="flex items-center gap-3">
                        {bestAtStart.current > 0 && (
                            <span className="text-sm font-bold text-bee" title="Ваш лучший результат">
                                рекорд {starRow(bestAtStart.current)}
                            </span>
                        )}
                        <button
                            type="button"
                            onClick={() => setShowNumbers((v) => !v)}
                            aria-pressed={showNumbers}
                            className={`rounded-xl border-2 px-3 py-1.5 text-xs font-bold transition-colors ${
                                showNumbers
                                    ? 'border-brand bg-brand/10 text-brand'
                                    : 'border-gray-200 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:border-brand'
                            }`}
                        >
                            {showNumbers ? '✓ векторы видны' : 'показать векторы'}
                        </button>
                    </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
                    <div className="min-w-[12rem] flex-1">
                        <div className="flex items-baseline justify-between">
                            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">ПОЛНОТА ВКУСА</span>
                            <span className="text-sm font-extrabold text-gray-700 dark:text-gray-200">
                                {state.rank} из {level.dimension}
                            </span>
                        </div>
                        <div className="mt-1.5 flex gap-1.5">
                            {Array.from({ length: level.dimension }, (_, i) => (
                                <span
                                    key={i}
                                    className={`h-3 flex-1 rounded-full border-2 transition-colors ${
                                        i < state.rank
                                            ? 'bg-feather border-feather-shade'
                                            : 'bg-gray-100 dark:bg-gray-700 border-gray-200 dark:border-gray-600'
                                    }`}
                                />
                            ))}
                        </div>
                    </div>

                    <div className="text-right">
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">ОСЕЧКИ</div>
                        <div className={`mt-1 text-lg font-extrabold ${state.misses === 0 ? 'text-feather-shade dark:text-feather' : 'text-fox'}`}>
                            {state.misses}
                        </div>
                    </div>
                </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-[20rem_1fr]">
                {/* — Котёл — */}
                <div className="card-soft p-5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                            Котёл
                        </span>
                        {state.added.length > 0 && !done && (
                            <button
                                type="button"
                                onClick={() => setState(removeLast(state))}
                                className="text-xs font-bold text-gray-400 hover:text-cardinal transition-colors"
                            >
                                вынуть последний
                            </button>
                        )}
                    </div>

                    {state.added.length === 0 ? (
                        <p className="mt-4 text-sm text-gray-400 dark:text-gray-500">
                            Пусто. Любой первый ингредиент даст новую суть — начните с чего угодно.
                        </p>
                    ) : (
                        <ul className="mt-3 space-y-3">
                            {state.added.map((ing, index) => (
                                <li key={ing.id} className="rounded-2xl border-2 border-feather bg-feather/10 p-3">
                                    <div className="flex items-center gap-2">
                                        <span className="text-lg">{ing.emoji}</span>
                                        <span className="font-bold text-gray-900 dark:text-white">{ing.name}</span>
                                        <span className="ml-auto text-xs font-bold text-feather-shade dark:text-feather">
                                            +грань {index + 1}
                                        </span>
                                    </div>
                                    <div className="mt-2">
                                        <FlavorProfile vector={ing.vector} compact />
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                {/* — Инвентарь — */}
                <div className="card-soft p-5">
                    <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Полка ингредиентов
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {level.ingredients.map((ing) => {
                            const used = isUsed(state, ing.id);
                            const rejection = state.rejections[ing.id];
                            const rejected = rejection !== undefined;
                            const justRejected =
                                state.lastEvent?.kind === 'rejected' && state.lastEvent.ingredientId === ing.id;

                            return (
                                <button
                                    key={ing.id}
                                    type="button"
                                    disabled={used || done}
                                    onClick={() => handlePick(ing)}
                                    className={`rounded-2xl border-2 p-3 text-left transition-all ${
                                        used
                                            ? 'border-feather/40 bg-feather/5 opacity-60 cursor-default'
                                            : rejected
                                                ? 'border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 opacity-70'
                                                : 'border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 hover:border-brand hover:bg-brand/5'
                                    } ${justRejected ? 'animate-pop-in' : ''} ${done ? 'cursor-default' : ''}`}
                                >
                                    <div className="flex items-center gap-2">
                                        <span className="text-lg">{ing.emoji}</span>
                                        <span className={`font-bold ${
                                            used || rejected
                                                ? 'text-gray-400 dark:text-gray-500'
                                                : 'text-gray-900 dark:text-white'
                                        }`}>
                                            {ing.name}
                                        </span>
                                        {used && <span className="ml-auto text-xs font-bold text-feather-shade dark:text-feather">в котле</span>}
                                    </div>

                                    <div className="mt-2">
                                        <FlavorProfile vector={ing.vector} compact />
                                    </div>

                                    {rejected && (
                                        <p className="mt-2 text-[11px] leading-snug text-gray-500 dark:text-gray-400">
                                            Не даёт новой сути:{' '}
                                            <b className="text-gray-600 dark:text-gray-300">
                                                {rejection || 'уже покрыт набором в котле'}
                                            </b>
                                        </p>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* — Итог — */}
            {done && (
                <div className="card-soft p-6">
                    <div className="text-3xl text-bee">{starRow(starsForBrew(state))}</div>
                    <h3 className="mt-2 text-xl font-extrabold text-gray-900 dark:text-white">
                        {state.misses === 0 ? 'Идеальный рецепт!' : `${level.recipeName} готов`}
                    </h3>
                    <p className="mt-1 text-gray-600 dark:text-gray-300">
                        {state.misses === 0
                            ? `Полный ранг ${level.dimension} из ${level.dimension} и ни одной осечки.`
                            : `Полный ранг собран за ${state.added.length} ${
                                state.added.length === 1 ? 'ингредиент' : 'ингредиента'
                            }, осечек: ${state.misses}. Идеальный рецепт — без единой.`}
                    </p>

                    {starsForBrew(state) > bestAtStart.current && (
                        <p className="mt-2 font-bold text-feather-shade dark:text-feather">Новый личный рекорд!</p>
                    )}

                    <div className="mt-5 flex flex-wrap gap-3">
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий рецепт
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={handleRestart}
                            className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm focus-visible:ring-brand-light"
                        >
                            Ещё раз
                        </button>
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm focus-visible:ring-gray-400"
                        >
                            К рецептам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default RankRecipeGame;
