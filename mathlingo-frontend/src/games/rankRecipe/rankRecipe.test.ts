// src/games/rankRecipe/rankRecipe.test.ts
//
// Тесты «Рецепта ранга». Проверяются два обещания: (1) математика ранга и
// разложения по базису — на ней держится вообще весь фидбэк игры, и
// (2) обещания генератора: базис в инвентаре есть, все приманки действительно
// зависимы, уровень собирается. Если приманка окажется независимой, она
// станет вторым правильным путём и «идеальный рецепт» перестанет что-то
// значить — а заметить это в UI можно только вручную.
import { describe, expect, it } from 'vitest';
import { fr, frFormat } from '../matrix/fraction';
import { cellsFromNumbers } from '../matrix/rowOps';
import { addsNewDirection, expressAsCombination, isIndependent, rank } from '../matrix/rank';
import { generateRecipeLevel, type RecipeSpec } from './generator';
import { RANK_RECIPE_LEVELS, RANK_RECIPE_SPECS, getLevelById, getNextLevelId } from './levels';
import {
    addIngredient, createCauldron, explainRejection, isUsed, removeLast,
    starsForBrew,
} from './engine';

const vec = (...xs: number[]) => xs.map((x) => fr(x));

describe('ранг и линейная независимость', () => {
    it('ранг пустой матрицы — ноль', () => {
        expect(rank([])).toBe(0);
    });

    it('ранг считает независимые строки, а не их количество', () => {
        expect(rank(cellsFromNumbers([[1, 0], [0, 1]]))).toBe(2);
        expect(rank(cellsFromNumbers([[1, 2], [2, 4]]))).toBe(1);      // вторая = 2 × первая
        expect(rank(cellsFromNumbers([[1, 2], [2, 4], [3, 6]]))).toBe(1);
        expect(rank(cellsFromNumbers([[0, 0], [0, 0]]))).toBe(0);
    });

    it('ранг видит зависимость, заметную только через три вектора', () => {
        // Ни одна пара не пропорциональна, но третий = первый + второй.
        const cells = cellsFromNumbers([[1, 0, 1], [0, 1, 1], [1, 1, 2]]);
        expect(rank(cells)).toBe(2);
        expect(isIndependent(cells)).toBe(false);
    });

    it('ранг не превышает меньшего из измерений', () => {
        expect(rank(cellsFromNumbers([[1, 2, 3], [4, 5, 6], [7, 8, 9], [1, 0, 0]]))).toBe(3);
    });

    it('addsNewDirection — относительное свойство, а не свойство вектора', () => {
        const v = vec(1, 1, 0);
        expect(addsNewDirection([], v)).toBe(true);
        expect(addsNewDirection(cellsFromNumbers([[1, 0, 0]]), v)).toBe(true);
        // При другом наборе тот же вектор уже ничего не добавляет.
        expect(addsNewDirection(cellsFromNumbers([[1, 0, 0], [0, 1, 0]]), v)).toBe(false);
    });

    it('нулевой вектор направления не добавляет никогда', () => {
        expect(addsNewDirection(cellsFromNumbers([[1, 0]]), vec(0, 0))).toBe(false);
        expect(addsNewDirection([], vec(0, 0))).toBe(false);
    });
});

describe('разложение по базису', () => {
    it('находит коэффициенты комбинации', () => {
        const basis = [vec(1, 0, 0), vec(0, 1, 0)];
        expect(expressAsCombination(basis, vec(2, 3, 0))!.map(frFormat)).toEqual(['2', '3']);
    });

    it('возвращает null, если вектор вне оболочки', () => {
        expect(expressAsCombination([vec(1, 0, 0)], vec(0, 1, 0))).toBeNull();
        expect(expressAsCombination([], vec(1, 0))).toBeNull();
    });

    it('пустой базис выражает только нулевой вектор', () => {
        expect(expressAsCombination([], vec(0, 0))).toEqual([]);
    });

    it('работает с дробными коэффициентами', () => {
        const basis = [vec(2, 0), vec(0, 4)];
        expect(expressAsCombination(basis, vec(1, 1))!.map(frFormat)).toEqual(['1/2', '1/4']);
    });

    it('при зависимом базисе даёт частное решение, а не падает', () => {
        const basis = [vec(1, 0), vec(2, 0)]; // второй = 2 × первый
        const x = expressAsCombination(basis, vec(4, 0));
        expect(x).not.toBeNull();
        // Проверяем не конкретные коэффициенты, а что комбинация верна.
        const sum = basis[0].map((_, i) =>
            basis.reduce((acc, b, k) => acc + Number(frFormat(x![k])) * Number(frFormat(b[i])), 0),
        );
        expect(sum).toEqual([4, 0]);
    });

    it('размерности обязаны совпадать', () => {
        expect(() => expressAsCombination([vec(1, 0, 0)], vec(1, 0))).toThrow();
    });
});

describe('генератор уровней', () => {
    it('собирает все пять уровней', () => {
        expect(RANK_RECIPE_LEVELS).toHaveLength(5);
        expect(RANK_RECIPE_LEVELS.map((l) => l.level_id)).toEqual(['rr-1', 'rr-2', 'rr-3', 'rr-4', 'rr-5']);
    });

    it.each(RANK_RECIPE_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: в инвентаре есть базис — уровень разрешим',
        (_id, level) => {
            const all = level.ingredients.map((i) => i.vector.map((x) => fr(x)));
            expect(rank(all)).toBe(level.dimension);
        },
    );

    it.each(RANK_RECIPE_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: ровно dimension ингредиентов образуют базис, остальные зависимы',
        (_id, level) => {
            // Жадно набираем независимый поднабор — его размер обязан совпасть
            // с размерностью, а «лишние» ингредиенты обязаны быть приманками.
            const chosen: number[][] = [];
            for (const ing of level.ingredients) {
                const cells = [...chosen, ing.vector].map((v) => v.map((x) => fr(x)));
                if (rank(cells) > chosen.length) chosen.push(ing.vector);
            }
            expect(chosen).toHaveLength(level.dimension);
            expect(level.ingredients.length).toBeGreaterThan(level.dimension);
        },
    );

    it.each(RANK_RECIPE_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: нет нулевых векторов и дублей',
        (_id, level) => {
            const seen = new Set<string>();
            for (const ing of level.ingredients) {
                expect(ing.vector.some((x) => x !== 0), `${ing.name} — нулевой вектор`).toBe(true);
                expect(ing.vector).toHaveLength(level.dimension);
                const key = ing.vector.join(',');
                expect(seen.has(key), `дубль вектора ${key}`).toBe(false);
                seen.add(key);
            }
            expect(new Set(level.ingredients.map((i) => i.name)).size).toBe(level.ingredients.length);
        },
    );

    it('на тире с ловушками есть приманка того же «силуэта», что и базисный вектор', () => {
        const level = getLevelById('rr-5')!;
        const support = (v: number[]) => v.map((x) => (x !== 0 ? 1 : 0)).join('');
        const groups = new Map<string, number>();
        for (const ing of level.ingredients) {
            groups.set(support(ing.vector), (groups.get(support(ing.vector)) ?? 0) + 1);
        }
        expect([...groups.values()].some((count) => count > 1)).toBe(true);
    });

    it('детерминирован: один seed — один и тот же инвентарь', () => {
        const spec = RANK_RECIPE_SPECS.find((s) => s.level_id === 'rr-3')!;
        const a = generateRecipeLevel(spec, spec.seed);
        const b = generateRecipeLevel(spec, spec.seed);
        expect(a.ingredients.map((i) => `${i.name}:${i.vector.join(',')}`))
            .toEqual(b.ingredients.map((i) => `${i.name}:${i.vector.join(',')}`));
    });

    it('устойчив на широком диапазоне seed', () => {
        const spec = RANK_RECIPE_SPECS.find((s) => s.level_id === 'rr-5')!;
        for (let s = 1; s <= 25; s++) {
            const level = generateRecipeLevel(spec as RecipeSpec, s * 101);
            const all = level.ingredients.map((i) => i.vector.map((x) => fr(x)));
            expect(rank(all)).toBe(level.dimension);
        }
    });
});

describe('котёл', () => {
    const level = getLevelById('rr-2')!;
    /** Ингредиенты, образующие базис, — «идеальный рецепт». */
    const perfectPath = () => {
        const chosen: typeof level.ingredients = [];
        for (const ing of level.ingredients) {
            const cells = [...chosen, ing].map((i) => i.vector.map((x) => fr(x)));
            if (rank(cells) > chosen.length) chosen.push(ing);
        }
        return chosen;
    };

    it('стартовое состояние пустое', () => {
        const state = createCauldron(level);
        expect(state.rank).toBe(0);
        expect(state.added).toHaveLength(0);
        expect(state.status).toBe('brewing');
        expect(starsForBrew(state)).toBe(3);
    });

    it('идеальный рецепт завершает зелье без промахов', () => {
        let state = createCauldron(level);
        for (const ing of perfectPath()) state = addIngredient(state, ing);
        expect(state.status).toBe('done');
        expect(state.rank).toBe(level.dimension);
        expect(state.misses).toBe(0);
        expect(starsForBrew(state)).toBe(3);
    });

    it('зависимый ингредиент отклоняется, в котёл не попадает и получает разбор', () => {
        const first = level.ingredients[0];
        const state = addIngredient(createCauldron(level), first);
        // Удвоенный вектор зависим от исходного при любом наборе — случай
        // детерминированный, а не «какая приманка попалась».
        const doubled = {
            ...first, id: 'test-double', name: 'Двойник',
            vector: first.vector.map((x) => x * 2),
        };

        const after = addIngredient(state, doubled);
        expect(after.misses).toBe(state.misses + 1);
        expect(after.added).toHaveLength(state.added.length); // в котёл не попал
        expect(after.rank).toBe(state.rank);                  // ранг не сдвинулся
        expect(after.status).toBe('brewing');
        expect(after.lastEvent).toEqual({ kind: 'rejected', ingredientId: 'test-double' });
        expect(after.rejections['test-double']).toBe(`2 × ${first.name}`);
    });

    it('приманка бесполезна не всегда — только относительно текущего котла', () => {
        // Ключевое свойство ранга: «проклятость» ингредиента зависит от того,
        // что уже в котле. Берём приманку и показываем, что в пустой котёл она
        // заходит нормально.
        const path = perfectPath();
        const decoy = level.ingredients.find((i) => !path.some((p) => p.id === i.id))!;
        const fresh = addIngredient(createCauldron(level), decoy);
        expect(fresh.misses).toBe(0);
        expect(fresh.rank).toBe(1);
    });

    it('разбор отклонения читается как рецепт', () => {
        const state = createCauldron(level);
        const first = level.ingredients[0];
        const withFirst = addIngredient(state, first);
        // Вектор, вдвое больший первого, всегда зависим от него.
        const doubled = { ...first, id: 'test-double', name: 'Двойник', vector: first.vector.map((x) => x * 2) };
        expect(explainRejection(withFirst, doubled)).toBe(`2 × ${first.name}`);
        // Коэффициент 1 не пишем.
        const same = { ...first, id: 'test-same', name: 'Копия' };
        expect(explainRejection(withFirst, same)).toBe(first.name);
    });

    it('повторное добавление того же ингредиента игнорируется', () => {
        const state = createCauldron(level);
        const first = addIngredient(state, level.ingredients[0]);
        expect(isUsed(first, level.ingredients[0].id)).toBe(true);
        expect(addIngredient(first, level.ingredients[0])).toBe(first);
    });

    it('после готовности новые ингредиенты не принимаются', () => {
        let state = createCauldron(level);
        for (const ing of perfectPath()) state = addIngredient(state, ing);
        const other = level.ingredients.find((i) => !isUsed(state, i.id));
        if (other) expect(addIngredient(state, other)).toBe(state);
    });

    it('removeLast пересчитывает ранг, а не вычитает единицу', () => {
        let state = createCauldron(level);
        const path = perfectPath();
        state = addIngredient(state, path[0]);
        state = addIngredient(state, path[1]);
        const back = removeLast(state);
        expect(back.added).toHaveLength(1);
        expect(back.rank).toBe(1);
        const empty = removeLast(back);
        expect(empty.rank).toBe(0);
        expect(removeLast(empty)).toBe(empty); // пустой котёл — no-op
    });

    it('звёзды снижаются с числом промахов', () => {
        const base = createCauldron(level);
        expect(starsForBrew({ ...base, misses: 0 })).toBe(3);
        expect(starsForBrew({ ...base, misses: 2 })).toBe(2);
        expect(starsForBrew({ ...base, misses: 3 })).toBe(1);
        expect(starsForBrew({ ...base, misses: 99 })).toBe(1);
    });
});

describe('навигация по уровням', () => {
    it('getNextLevelId ведёт по цепочке и заканчивается', () => {
        expect(getNextLevelId('rr-1')).toBe('rr-2');
        expect(getNextLevelId('rr-5')).toBeUndefined();
        expect(getNextLevelId('нет-такого')).toBeUndefined();
    });
});
