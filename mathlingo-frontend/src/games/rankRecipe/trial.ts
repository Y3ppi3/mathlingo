// src/games/rankRecipe/trial.ts
//
// Пробный раунд «Рецепта ранга» — первое знакомство до обычного уровня.
// В котле уже лежит (1, 0); на выбор (2, 0) и (0, 1). Проверка — тот же
// движок addIngredient, что и в обычной игре (ранг считает matrix/rank), здесь
// только сценарий и объяснения. Пробный раунд ничего не отправляет: ни
// звёзд, ни прогресса, ни телеметрии — это решает компонент, а модуль чистый.
//
// Никаких импортов React/DOM.
import type { Ingredient, RankLevel } from './generator';
import { addIngredient, createCauldron, type CauldronState } from './engine';

// Имена — только для примера, их нет в INGREDIENT_NAMES: на полке настоящего
// уровня тот же «Уголь» мог бы иметь другой вектор и запутать.
export const TRIAL_BASE: Ingredient = { id: 'trial-base', emoji: '🪵', name: 'Кора', vector: [1, 0] };
/** Та же грань, вдвое сильнее: усиливает существующий вкус, ранг не растёт. */
export const TRIAL_SAME: Ingredient = { id: 'trial-same', emoji: '🌾', name: 'Тмин', vector: [2, 0] };
/** Новое направление: ранг растёт с 1 до 2. */
export const TRIAL_NEW: Ingredient = { id: 'trial-new', emoji: '🌱', name: 'Мята', vector: [0, 1] };

/** Порядок на полке: верный ответ не первым, чтобы его не выбирали «по месту». */
export const TRIAL_OPTIONS: Ingredient[] = [TRIAL_SAME, TRIAL_NEW];

export const TRIAL_LEVEL: RankLevel = {
    level_id: 'rank_recipe_trial',
    title: 'Пробный котёл',
    tier: 0,
    dimension: 2,
    recipeName: 'Пробное зелье',
    ingredients: [TRIAL_BASE, ...TRIAL_OPTIONS],
    perfectPicks: 2,
};

export const vectorText = (v: number[]): string => `(${v.join(', ')})`;

export interface TrialState {
    cauldron: CauldronState;
    /** Последний выбор и объяснение к нему; null — ещё не выбирали. */
    answer: { ingredientId: string; correct: boolean; explanation: string } | null;
    solved: boolean;
}

/** Старт: (1, 0) уже в котле, ранг 1 из 2. */
export const createTrial = (): TrialState => ({
    cauldron: addIngredient(createCauldron(TRIAL_LEVEL), TRIAL_BASE),
    answer: null,
    solved: false,
});

/**
 * Выбор ингредиента. Решает движок: принят — ранг вырос. Ошибка не
 * накапливается и не блокирует: котёл остаётся прежним, можно выбрать снова.
 */
export const pickTrial = (state: TrialState, ingredient: Ingredient): TrialState => {
    if (state.solved) return state;
    const next = addIngredient(state.cauldron, ingredient);
    const accepted = next.lastEvent?.kind === 'accepted' && next.rank > state.cauldron.rank;
    if (accepted) {
        return {
            cauldron: next,
            solved: true,
            answer: {
                ingredientId: ingredient.id,
                correct: true,
                explanation:
                    `${vectorText(ingredient.vector)} добавляет новое направление — вкус, которого в котле не было, — ` +
                    `и повышает ранг с ${state.cauldron.rank} до ${next.rank}.`,
            },
        };
    }
    // Разбор от движка: «2 × Кора» — из чего складывается выбранный вектор.
    const mix = next.rejections[ingredient.id] || '';
    return {
        // Отклонённый ингредиент в котёл не попадает: состояние котла прежнее.
        cauldron: state.cauldron,
        solved: false,
        answer: {
            ingredientId: ingredient.id,
            correct: false,
            explanation:
                `${vectorText(ingredient.vector)}${mix ? ` = ${mix}` : ''} — тот же вкус, что уже в котле, только сильнее. ` +
                `Он усиливает существующий вкус, но нового направления не даёт: ранг остаётся ${state.cauldron.rank}. ` +
                'Попробуйте другой ингредиент.',
        },
    };
};
