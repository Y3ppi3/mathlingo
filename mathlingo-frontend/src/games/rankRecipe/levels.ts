// src/games/rankRecipe/levels.ts
//
// Пять уровней «Рецепта ранга». Прогрессия — по разделу 3 роадмапа: рост
// размерности, затем визуально похожие приманки, затем «проклятые»
// ингредиенты (комбинации нескольких базисных). Тир 4 (число
// обусловленности / «чистота» зелья) роадмап сам выносит за MVP — его здесь
// нет: он требует SVD, а значит float, и ломает точную арифметику, на
// которой держится однозначный ответ «даёт направление или нет».
import { generateRecipeLevel, type RankLevel, type RecipeSpec } from './generator';

interface SpecWithSeed extends RecipeSpec {
    seed: number;
}

const SPECS: SpecWithSeed[] = [
    {
        level_id: 'rr-1',
        title: 'Две грани',
        tier: 1,
        dimension: 2,
        decoys: 2,
        maxEntry: 3,
        lookalikes: 0,
        seed: 1201,
    },
    {
        level_id: 'rr-2',
        title: 'Три грани',
        tier: 1,
        dimension: 3,
        decoys: 3,
        maxEntry: 3,
        lookalikes: 0,
        seed: 2311,
    },
    {
        level_id: 'rr-3',
        title: 'Обманчивое сходство',
        tier: 2,
        dimension: 3,
        decoys: 4,
        maxEntry: 3,
        lookalikes: 2,
        seed: 3407,
    },
    {
        level_id: 'rr-4',
        title: 'Четыре грани',
        tier: 2,
        dimension: 4,
        decoys: 4,
        maxEntry: 3,
        lookalikes: 1,
        seed: 4519,
    },
    {
        level_id: 'rr-5',
        title: 'Проклятые ингредиенты',
        tier: 3,
        dimension: 4,
        decoys: 6,
        maxEntry: 3,
        lookalikes: 3,
        seed: 5623,
    },
];

/**
 * Готовые уровни. Собираются один раз при импорте: если спецификация окажется
 * несобираемой, падаем громко на старте, а не даём игроку упереться в
 * неразрешимый уровень (тот же приём, что в остальных играх).
 */
export const RANK_RECIPE_LEVELS: RankLevel[] = SPECS.map(({ seed, ...spec }) =>
    generateRecipeLevel(spec, seed),
);

export const getLevelById = (levelId: string): RankLevel | undefined =>
    RANK_RECIPE_LEVELS.find((l) => l.level_id === levelId);

export const getNextLevelId = (levelId: string): string | undefined => {
    const index = RANK_RECIPE_LEVELS.findIndex((l) => l.level_id === levelId);
    return index >= 0 ? RANK_RECIPE_LEVELS[index + 1]?.level_id : undefined;
};

export { SPECS as RANK_RECIPE_SPECS };
