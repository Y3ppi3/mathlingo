// src/games/rankRecipe/generator.ts
//
// Генерация уровней «Рецепта ранга». Тот же принцип, что во «Взломе:
// Эшелон», — строим ОТ ОТВЕТА, а не подбираем: сначала берём базис
// (гарантированно независимый набор из d векторов), затем добавляем
// приманки, каждая из которых по построению является линейной комбинацией
// базиса. Разрешимость уровня и наличие ловушек — свойства построения, а не
// результат проверки перебором.
//
// Никаких импортов React/DOM.
import { mulberry32, randInt, shuffle } from '../rng';
import { fr } from '../matrix/fraction';
import type { Cells } from '../matrix/rowOps';
import { rank } from '../matrix/rank';
import { INGREDIENT_NAMES, RECIPE_NAMES } from './flavors';

export interface Ingredient {
    id: string;
    emoji: string;
    name: string;
    /** Целочисленный вектор свойств длины dimension. */
    vector: number[];
}

export interface RankLevel {
    level_id: string;
    title: string;
    tier: number;
    dimension: number;
    recipeName: string;
    /** Инвентарь: базис и приманки вперемешку, без пометок «кто есть кто». */
    ingredients: Ingredient[];
    /** Сколько ингредиентов нужно в идеальном рецепте (= dimension). */
    perfectPicks: number;
}

export interface RecipeSpec {
    level_id: string;
    title: string;
    tier: number;
    dimension: number;
    /** Сколько приманок (линейных комбинаций базиса) подмешать в инвентарь. */
    decoys: number;
    /** Верхняя граница координаты — чтобы полоски вкусов оставались читаемыми. */
    maxEntry: number;
    /**
     * Сколько приманок обязаны совпадать с базисным вектором по «силуэту» —
     * набору ненулевых координат. Такая приманка выглядит как близкая родня
     * настоящего ингредиента: полоски стоят на тех же местах. Это и есть
     * «проклятые ингредиенты» тира 3 — ловушка честная, потому что состав
     * виден, обманчиво только внешнее сходство.
     */
    lookalikes: number;
}

const toCells = (vectors: number[][]): Cells => vectors.map((v) => v.map((x) => fr(x)));

const sameSupport = (a: number[], b: number[]): boolean =>
    a.length === b.length && a.every((x, i) => (x !== 0) === (b[i] !== 0));

const equalVectors = (a: number[], b: number[]): boolean =>
    a.length === b.length && a.every((x, i) => x === b[i]);

/** Случайный неотрицательный вектор; хотя бы одна координата ненулевая. */
const randomVector = (rng: () => number, dim: number, maxEntry: number): number[] => {
    for (let attempt = 0; attempt < 50; attempt++) {
        const v = Array.from({ length: dim }, () => (rng() < 0.4 ? 0 : randInt(rng, 1, maxEntry)));
        if (v.some((x) => x !== 0)) return v;
    }
    return Array.from({ length: dim }, (_, i) => (i === 0 ? 1 : 0));
};

/** Целочисленная линейная комбинация подмножества базиса с малыми коэффициентами. */
const randomCombination = (rng: () => number, basis: number[][], dim: number): number[] => {
    const howMany = randInt(rng, 1, Math.min(3, basis.length));
    const chosen = shuffle(rng, basis.map((_, i) => i)).slice(0, howMany);
    const out = new Array(dim).fill(0);
    for (const index of chosen) {
        const coefficient = randInt(rng, 1, 2);
        for (let i = 0; i < dim; i++) out[i] += coefficient * basis[index][i];
    }
    return out;
};

const attempt = (spec: RecipeSpec, seed: number): RankLevel | null => {
    const rng = mulberry32(seed);
    const dim = spec.dimension;

    // — Базис: d независимых векторов —
    const basis: number[][] = [];
    let guard = 0;
    while (basis.length < dim && guard++ < 300) {
        const v = randomVector(rng, dim, spec.maxEntry);
        if (basis.some((b) => equalVectors(b, v))) continue;
        if (rank(toCells([...basis, v])) !== basis.length + 1) continue; // не добавил направления
        basis.push(v);
    }
    if (basis.length < dim) return null;

    // — Приманки: линейные комбинации базиса —
    const decoys: number[][] = [];
    let lookalikes = 0;
    guard = 0;
    while (decoys.length < spec.decoys && guard++ < 600) {
        const v = randomCombination(rng, basis, dim);
        if (v.every((x) => x === 0)) continue;
        if (v.some((x) => x > spec.maxEntry * 3)) continue; // полоска уедет за край
        if (basis.some((b) => equalVectors(b, v))) continue;
        if (decoys.some((d) => equalVectors(d, v))) continue;

        const looksLikeBasis = basis.some((b) => sameSupport(b, v));
        // Сначала добираем нужное число «двойников», потом всё остальное:
        // иначе случайные приманки заполнят инвентарь до того, как найдётся
        // хоть один похожий силуэт.
        if (lookalikes < spec.lookalikes && !looksLikeBasis) continue;
        if (looksLikeBasis) lookalikes++;
        decoys.push(v);
    }
    if (decoys.length < spec.decoys || lookalikes < spec.lookalikes) return null;

    // — Контроль качества —

    // Каждая приманка обязана быть зависимой от полного базиса: иначе она не
    // приманка, а второй правильный путь, и «полный ранг» достигался бы
    // случайным тыком.
    for (const d of decoys) {
        if (rank(toCells([...basis, d])) !== dim) return null;
    }
    // Инвентарь целиком должен давать полный ранг — уровень разрешим.
    if (rank(toCells([...basis, ...decoys])) !== dim) return null;

    const total = basis.length + decoys.length;
    if (total > INGREDIENT_NAMES.length) return null;

    const names = shuffle(rng, INGREDIENT_NAMES).slice(0, total);
    const vectors = shuffle(rng, [...basis, ...decoys]);
    const ingredients: Ingredient[] = vectors.map((vector, i) => ({
        id: `${spec.level_id}-i${i}`,
        emoji: names[i].emoji,
        name: names[i].name,
        vector,
    }));

    return {
        level_id: spec.level_id,
        title: spec.title,
        tier: spec.tier,
        dimension: dim,
        recipeName: RECIPE_NAMES[(spec.tier - 1) % RECIPE_NAMES.length],
        ingredients,
        perfectPicks: dim,
    };
};

/**
 * Собирает уровень, перебирая seed'ы до первого, прошедшего контроль
 * качества. Детерминирован: один и тот же spec+seed всегда даёт один и тот же
 * инвентарь (иначе рекорды между заходами несравнимы).
 */
export const generateRecipeLevel = (spec: RecipeSpec, seed: number): RankLevel => {
    for (let offset = 0; offset < 400; offset++) {
        const level = attempt(spec, seed + offset * 7919);
        if (level) return level;
    }
    throw new Error(`Не удалось собрать уровень ${spec.level_id} — ослабьте ограничения спецификации`);
};
