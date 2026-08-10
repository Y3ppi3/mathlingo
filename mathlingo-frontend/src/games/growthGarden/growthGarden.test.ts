// src/games/growthGarden/growthGarden.test.ts
import { describe, expect, it } from 'vitest';
import {
    buildPlant, exactHeight, fastestDay, halfCrossingDay, halfLimit,
    heightSeries, incrementSeries, midpoint,
    type PlantSpec,
} from './logistic';
import {
    allBetsPlaced, createRun, deviationFor, placeBet, reveal, starsForRun, totalDeviation,
} from './engine';
import {
    GROWTH_GARDEN_LEVELS, GROWTH_GARDEN_SPECS, buildGarden, getLevelById,
    type GardenLevelSpec,
} from './levels';

const ficus = (): PlantSpec => ({
    id: 'ficus', name: 'Фикус', emoji: '🪴', limit: 100, steepness: 0.8, bestDay: 9,
});

describe('логистическая кривая', () => {
    it('в момент перегиба высота равна ровно половине предела', () => {
        const spec = ficus();
        expect(exactHeight(spec, midpoint(spec))).toBeCloseTo(halfLimit(spec), 10);
    });

    it('растёт монотонно и стремится к пределу, не превышая его', () => {
        const spec = ficus();
        const heights = heightSeries(spec, 40);
        for (let day = 1; day < heights.length; day += 1) {
            expect(heights[day]).toBeGreaterThanOrEqual(heights[day - 1]);
            expect(heights[day]).toBeLessThanOrEqual(spec.limit);
        }
        expect(heights[40]).toBe(spec.limit);
    });

    it('прирост максимален там же, где точная производная', () => {
        const spec = ficus();
        const increments = incrementSeries(heightSeries(spec, 20));
        const peak = fastestDay(increments);
        // Точная производная k·g·(1 − g/L) — считаем её в середине каждого дня.
        const rate = (t: number) => {
            const g = exactHeight(spec, t);
            return spec.steepness * g * (1 - g / spec.limit);
        };
        let exactPeak = 1;
        for (let day = 2; day <= 20; day += 1) {
            if (rate(day - 0.5) > rate(exactPeak - 0.5)) exactPeak = day;
        }
        expect(peak).toBe(exactPeak);
    });

    it('fastestDay падает на ничьей', () => {
        expect(() => fastestDay([0, 5, 5, 1])).toThrow(/ничья/);
    });

    it('halfCrossingDay находит первый день выше половины', () => {
        const spec = ficus();
        const heights = heightSeries(spec, 15);
        const day = halfCrossingDay(spec, heights);
        expect(heights[day]).toBeGreaterThanOrEqual(halfLimit(spec));
        expect(heights[day - 1]).toBeLessThan(halfLimit(spec));
    });
});

describe('buildPlant', () => {
    it('собирает растение и заполняет ряды по дням', () => {
        const plant = buildPlant(ficus(), 15);
        expect(plant.heights).toHaveLength(16);
        expect(plant.increments).toHaveLength(16);
        expect(plant.increments[0]).toBe(0);
        expect(plant.heights[9] - plant.heights[8]).toBe(plant.increments[9]);
    });

    it('заявленный bestDay действительно двигает кривую, а не только подпись', () => {
        // bestDay задаёт x0, поэтому пик едет вместе с ним. Проверка
        // «наблюдаемый пик === заявленный» в buildPlant ловит не опечатку в
        // спеке, а порчу от округления — см. следующий тест.
        for (const day of [5, 7, 9, 11]) {
            expect(buildPlant({ ...ficus(), bestDay: day }, 15).bestDay).toBe(day);
            expect(fastestDay(buildPlant({ ...ficus(), bestDay: day }, 15).increments)).toBe(day);
        }
    });

    it('отвергает день за пределами срока наблюдения', () => {
        expect(() => buildPlant({ ...ficus(), bestDay: 40 }, 15)).toThrow(/вне отрезка/);
    });

    it('отвергает слишком пологую кривую — там максимум прироста делят несколько дней', () => {
        // При маленькой крутизне и низком пределе округление до сантиметра
        // делает соседние приросты одинаковыми: верного ответа нет.
        expect(() => buildPlant({ ...ficus(), limit: 20, steepness: 0.3 }, 15)).toThrow(/несколько дней|максимальный прирост/);
    });
});

describe('уровни', () => {
    it('собираются все пять и находятся по id', () => {
        expect(GROWTH_GARDEN_LEVELS).toHaveLength(5);
        expect(GROWTH_GARDEN_LEVELS.map((l) => l.level_id)).toEqual(['gg-1', 'gg-2', 'gg-3', 'gg-4', 'gg-5']);
        expect(getLevelById('gg-3')?.title).toBe('Тыква');
        expect(getLevelById('нет такой')).toBeUndefined();
    });

    it.each(GROWTH_GARDEN_LEVELS.flatMap((l) => l.plants.map((p) => [`${l.level_id}/${p.id}`, l, p] as const)))(
        '%s: правило «половина предела» действительно указывает на день максимального роста',
        (_key, level, plant) => {
            expect(halfCrossingDay(plant, plant.heights)).toBe(plant.bestDay);
            expect(fastestDay(plant.increments)).toBe(plant.bestDay);
            expect(plant.bestDay).toBeLessThanOrEqual(level.totalDays);
        },
    );

    it.each(GROWTH_GARDEN_LEVELS.flatMap((l) => l.plants.map((p) => [`${l.level_id}/${p.id}`, l, p] as const)))(
        '%s: максимум прироста строго выше соседних дней',
        (_key, _level, plant) => {
            const peak = plant.increments[plant.bestDay];
            const neighbours = [plant.increments[plant.bestDay - 1], plant.increments[plant.bestDay + 1]]
                .filter((v) => v !== undefined);
            expect(neighbours.length).toBeGreaterThan(0);
            neighbours.forEach((v) => expect(peak).toBeGreaterThan(v));
        },
    );

    it('ровно одна грядка показывает пик внутри окна наблюдения', () => {
        const traps = GROWTH_GARDEN_LEVELS.filter(
            (l) => l.plants.some((p) => p.bestDay <= l.window),
        );
        expect(traps.map((l) => l.level_id)).toEqual(['gg-3']);
    });

    it('на остальных грядках к концу окна не видно даже половины предела', () => {
        for (const level of GROWTH_GARDEN_LEVELS) {
            for (const plant of level.plants) {
                if (plant.bestDay <= level.window) continue;
                expect(plant.heights[level.window]).toBeLessThan(halfLimit(plant));
            }
        }
    });

    it('в окне наблюдения уже есть за что зацепиться — рост заметен', () => {
        for (const level of GROWTH_GARDEN_LEVELS) {
            for (const plant of level.plants) {
                // Иначе игрок смотрит на столбик нулей и гадает.
                expect(plant.heights[level.window]).toBeGreaterThanOrEqual(3);
            }
        }
    });

    /**
     * Главная проверка играбельности, найденная на живых данных. Честный способ
     * рассуждения — прикинуть, во сколько раз растение прибавляет за день, и
     * дотянуть до половины предела. Если окно кончается слишком рано, кривая
     * успевает загнуться раньше, чем игрок доедет до половины по своей оценке,
     * и правильный метод даёт ответ НА ДЕНЬ РАНЬШЕ настоящего. Требуем, чтобы к
     * концу окна растение прошло хотя бы восьмую часть предела: тогда до
     * половины остаётся не больше пары удвоений и загиб ещё не мешает.
     */
    it('к концу окна до половины остаётся не больше пары удвоений', () => {
        for (const level of GROWTH_GARDEN_LEVELS) {
            for (const plant of level.plants) {
                if (plant.bestDay <= level.window) continue; // ловушка — там пик уже виден
                expect(plant.heights[level.window] * 8).toBeGreaterThanOrEqual(plant.limit);
            }
        }
    });

    it('подсказки слабеют от тира к тиру', () => {
        const byTier = (tier: number) => GROWTH_GARDEN_LEVELS.filter((l) => l.tier === tier);
        expect(byTier(1).every((l) => l.showIncrements && l.showHalfHint)).toBe(true);
        expect(byTier(2).every((l) => l.showIncrements && !l.showHalfHint)).toBe(true);
        expect(byTier(3).every((l) => !l.showIncrements && !l.showHalfHint)).toBe(true);
    });

    it('число растений не убывает и в конце их больше, чем в начале', () => {
        const counts = GROWTH_GARDEN_LEVELS.map((l) => l.plants.length);
        for (let i = 1; i < counts.length; i += 1) {
            expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
        }
        expect(counts[counts.length - 1]).toBeGreaterThan(counts[0]);
    });

    it('дни максимального роста в грядке разные — общей ставкой не отделаться', () => {
        for (const level of GROWTH_GARDEN_LEVELS) {
            const days = level.plants.map((p) => p.bestDay);
            expect(new Set(days).size).toBe(days.length);
        }
    });

    const brokenSpec = (patch: Partial<GardenLevelSpec>): GardenLevelSpec => ({
        ...GROWTH_GARDEN_SPECS[0], ...patch,
    });

    it('buildGarden отвергает окно во весь срок', () => {
        expect(() => buildGarden(brokenSpec({ window: 15 }))).toThrow(/весь срок/);
    });

    it('buildGarden отвергает слишком короткое окно', () => {
        expect(() => buildGarden(brokenSpec({ window: 2 }))).toThrow(/меньше трёх дней/);
    });

    it('buildGarden отвергает два растения с одинаковым id', () => {
        const plant = GROWTH_GARDEN_SPECS[0].plants[0];
        expect(() => buildGarden(brokenSpec({ plants: [plant, plant] }))).toThrow(/одинаковым id/);
    });
});

describe('engine', () => {
    const level = GROWTH_GARDEN_LEVELS[3]; // «Две грядки» — два растения
    const solved = () =>
        level.plants.reduce((run, plant, i) => placeBet(level, run, i, plant.bestDay), createRun(level));

    it('стартует без ставок', () => {
        const run = createRun(level);
        expect(run.bets).toEqual([null, null]);
        expect(allBetsPlaced(run)).toBe(false);
        expect(run.status).toBe('betting');
    });

    it('ставка вне срока наблюдения не принимается', () => {
        const run = createRun(level);
        expect(placeBet(level, run, 0, 0)).toBe(run);
        expect(placeBet(level, run, 0, level.totalDays + 1)).toBe(run);
    });

    it('повторная ставка на тот же день ничего не меняет', () => {
        const run = placeBet(level, createRun(level), 0, 5);
        expect(placeBet(level, run, 0, 5)).toBe(run);
    });

    it('ставку можно переставить до прокрутки', () => {
        const run = placeBet(level, placeBet(level, createRun(level), 0, 5), 0, 8);
        expect(run.bets[0]).toBe(8);
    });

    it('прокрутка не запускается, пока хоть одна ставка пуста', () => {
        const run = placeBet(level, createRun(level), 0, 5);
        expect(reveal(run)).toBe(run);
    });

    it('после прокрутки ставки заморожены', () => {
        const revealed = reveal(solved());
        expect(revealed.status).toBe('revealed');
        expect(placeBet(level, revealed, 0, 3)).toBe(revealed);
        expect(reveal(revealed)).toBe(revealed);
    });

    it('точные ставки дают три звезды', () => {
        const run = reveal(solved());
        expect(totalDeviation(level, run)).toBe(0);
        expect(starsForRun(level, run)).toBe(3);
    });

    it('промах на день по одному растению оставляет две звезды', () => {
        const run = reveal(placeBet(level, solved(), 0, level.plants[0].bestDay + 1));
        expect(deviationFor(level, run, 0)).toBe(1);
        expect(deviationFor(level, run, 1)).toBe(0);
        expect(starsForRun(level, run)).toBe(2);
    });

    it('промах в среднем больше дня на растение оставляет одну звезду', () => {
        const run = reveal(
            placeBet(level, placeBet(level, solved(), 0, level.plants[0].bestDay + 2), 1, level.plants[1].bestDay + 1),
        );
        expect(totalDeviation(level, run)).toBe(3);
        expect(starsForRun(level, run)).toBe(1);
    });

    it('до прокрутки звёзд нет', () => {
        expect(starsForRun(level, solved())).toBe(0);
    });

    it('каждый уровень проходится на три звезды', () => {
        for (const l of GROWTH_GARDEN_LEVELS) {
            const run = reveal(l.plants.reduce((r, p, i) => placeBet(l, r, i, p.bestDay), createRun(l)));
            expect(starsForRun(l, run)).toBe(3);
        }
    });
});
