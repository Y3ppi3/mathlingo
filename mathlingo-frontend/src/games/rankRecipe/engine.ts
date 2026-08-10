// src/games/rankRecipe/engine.ts
//
// Машина состояний «Рецепта ранга». Чистая и иммутабельная: каждое действие
// возвращает НОВОЕ состояние. Компонент только рисует состояние.
//
// Правило одно и оно же — определение ранга: ингредиент принимается ровно
// тогда, когда он выводит за пределы линейной оболочки того, что уже в котле.
// Отсюда же следует, что «бесполезность» — свойство ситуации, а не предмета:
// тот же ингредиент при другом наборе в котле оказался бы полезен.
//
// Промах не отнимает попытку и не заканчивает заход: он снижает звёзды и
// показывает РАЗБОР («Уголь = 2 × Мухомор»). Тон проекта — спокойный, ошибка
// должна учить, а не наказывать.
//
// Никаких импортов React/DOM.
import { Frac, fr, frFormat, frIsZero } from '../matrix/fraction';
import type { Cells } from '../matrix/rowOps';
import { expressAsCombination, rank } from '../matrix/rank';
import type { Ingredient, RankLevel } from './generator';

export interface Rejection {
    ingredientId: string;
    /** Разбор вида «2 × Мухомор + Полынь»; пусто, если разложить не удалось. */
    explanation: string;
}

export interface CauldronState {
    dimension: number;
    /** Ингредиенты в котле, в порядке добавления. */
    added: Ingredient[];
    rank: number;
    /** Разборы отклонённых ингредиентов по id — показываются в инвентаре. */
    rejections: Record<string, string>;
    misses: number;
    status: 'brewing' | 'done';
    /** Последнее событие — UI разово подсвечивает результат хода. */
    lastEvent: { kind: 'accepted' | 'rejected'; ingredientId: string } | null;
}

export const createCauldron = (level: RankLevel): CauldronState => ({
    dimension: level.dimension,
    added: [],
    rank: 0,
    rejections: {},
    misses: 0,
    status: 'brewing',
    lastEvent: null,
});

const toCells = (ingredients: Ingredient[]): Cells =>
    ingredients.map((ing) => ing.vector.map((x) => fr(x)));

/** Ингредиент уже в котле — повторно его не предлагаем. */
export const isUsed = (state: CauldronState, ingredientId: string): boolean =>
    state.added.some((i) => i.id === ingredientId);

/**
 * Разбор «почему не даёт новой сути»: раскладываем вектор по тому, что уже в
 * котле. Коэффициент 1 не пишем («Полынь», а не «1 × Полынь») — так строка
 * читается как рецепт, а не как формула.
 */
export const explainRejection = (state: CauldronState, candidate: Ingredient): string => {
    const coefficients = expressAsCombination(
        state.added.map((i) => i.vector.map((x) => fr(x))),
        candidate.vector.map((x) => fr(x)),
    );
    if (coefficients === null) return '';

    const parts: string[] = [];
    coefficients.forEach((coefficient: Frac, index: number) => {
        if (frIsZero(coefficient)) return;
        const text = frFormat(coefficient);
        const name = state.added[index].name;
        parts.push(text === '1' ? name : `${text} × ${name}`);
    });
    return parts.join(' + ');
};

/**
 * Бросить ингредиент в котёл.
 *
 * Принят — если ранг вырос. Отклонён — если нет; тогда ингредиент в котёл НЕ
 * попадает (иначе он занимал бы место и путал состав), но получает разбор и
 * остаётся виден в инвентаре как проверенный.
 */
export const addIngredient = (state: CauldronState, ingredient: Ingredient): CauldronState => {
    if (state.status !== 'brewing') return state;
    if (isUsed(state, ingredient.id)) return state;

    const nextAdded = [...state.added, ingredient];
    const nextRank = rank(toCells(nextAdded));

    if (nextRank === state.rank) {
        return {
            ...state,
            misses: state.misses + 1,
            rejections: { ...state.rejections, [ingredient.id]: explainRejection(state, ingredient) },
            lastEvent: { kind: 'rejected', ingredientId: ingredient.id },
        };
    }

    return {
        ...state,
        added: nextAdded,
        rank: nextRank,
        status: nextRank === state.dimension ? 'done' : 'brewing',
        lastEvent: { kind: 'accepted', ingredientId: ingredient.id },
    };
};

/**
 * Вынуть последний добавленный ингредиент. Ранг пересчитывается с нуля, а не
 * «откатывается»: ранг не аддитивен по шагам, и вычитание единицы дало бы
 * неверный результат, если в котле оказались зависимые векторы.
 */
export const removeLast = (state: CauldronState): CauldronState => {
    if (state.status !== 'brewing' || state.added.length === 0) return state;
    const added = state.added.slice(0, -1);
    return { ...state, added, rank: rank(toCells(added)), lastEvent: null };
};

export const resetCauldron = (level: RankLevel): CauldronState => createCauldron(level);

/**
 * Звёзды за заход: идеальный рецепт (ни одного промаха) — 3, до двух
 * промахов — 2, иначе 1. Провала нет: зелье в итоге собирается всегда, и
 * «ещё раз» существует ради трёх звёзд, а не ради права пройти дальше.
 */
export const starsForBrew = (state: CauldronState): 1 | 2 | 3 => {
    if (state.misses === 0) return 3;
    return state.misses <= 2 ? 2 : 1;
};
