import { describe, expect, it } from 'vitest';
import {
    buildWave, damageAt, frontLoaded, hitAt, minimumTiles, simulate,
    type Wave, type WaveSpec,
} from './wave';
import { INTEGRATOR_SHIELD_LEVELS, INTEGRATOR_SHIELD_SPECS, getLevelById } from './levels';
import {
    createRun, outcomeOf, reveal, setTiles, starsForRun, survivedUntil, tilesLeft, tilesUsed,
    toggleCell, SLACK_TILES, type ShieldRun,
} from './engine';

const baseSpec: WaveSpec = {
    level_id: 'test',
    title: 'Проверочная',
    tier: 1,
    story: '',
    minutes: 4,
    perMinute: 3,
    capacity: 10,
    budget: 8,
    hits: [{ minute: 3, damage: 5, label: 'Удар' }],
};

const spec = (patch: Partial<WaveSpec>): WaveSpec => ({ ...baseSpec, ...patch });

// — Прокрутка волны —

describe('simulate', () => {
    it('копит запас слева направо', () => {
        const wave = buildWave(spec({ hits: [{ minute: 4, damage: 1, label: 'У' }] }));
        const outcome = simulate(wave, [1, 2, 3, 0]);
        expect(outcome.chargedAt).toEqual([0, 1, 3, 6, 6]);
        expect(outcome.leak).toBe(0);
        expect(outcome.used).toBe(6);
    });

    it('вычитает урон в минуту удара', () => {
        const wave = buildWave(spec({}));
        const outcome = simulate(wave, [3, 2, 0, 0]);
        // На 4-й минуте заряжать уже нечем: удар забрал весь запас.
        expect(outcome.chargedAt).toEqual([0, 3, 5, 5, 0]);
        expect(outcome.storedAt).toEqual([0, 3, 5, 0, 0]);
        expect(outcome.leak).toBe(0);
    });

    it('заряд той же минуты успевает к удару', () => {
        const wave = buildWave(spec({}));
        expect(simulate(wave, [2, 0, 3, 0]).leak).toBe(0);
    });

    it('считает пробой и не роняет остаток волны', () => {
        const wave = buildWave(spec({}));
        const outcome = simulate(wave, [1, 1, 0, 0]);
        expect(outcome.leak).toBe(3);
        expect(outcome.breaches).toEqual([{ minute: 3, damage: 5, available: 2, leak: 3 }]);
        expect(outcome.storedAt[4]).toBe(0);
    });

    it('теряет всё, что не влезло в накопитель', () => {
        const wave = buildWave(spec({ capacity: 5, perMinute: 4 }));
        const outcome = simulate(wave, [4, 4, 0, 0]);
        expect(outcome.overflow).toBe(3);
        expect(outcome.chargedAt[2]).toBe(5);
    });

    it('пустая раскладка — пробой на всю силу удара', () => {
        const wave = buildWave(spec({}));
        expect(simulate(wave, [0, 0, 0, 0]).leak).toBe(5);
    });
});

describe('damageAt / hitAt', () => {
    it('находят удар по минуте и молчат на пустых', () => {
        const wave = buildWave(spec({}));
        expect(damageAt(wave, 3)).toBe(5);
        expect(damageAt(wave, 2)).toBe(0);
        expect(hitAt(wave, 3)?.label).toBe('Удар');
        expect(hitAt(wave, 1)).toBeUndefined();
    });
});

// — Оптимум —

/** Независимый перебор без всякой динамики: рекурсия с отсечением. */
const bruteForceMin = (wave: WaveSpec): number => {
    let best = Infinity;
    const walk = (minute: number, stored: number, used: number) => {
        if (used >= best) return;
        if (minute > wave.minutes) { best = used; return; }
        const damage = damageAt(wave, minute);
        for (let put = 0; put <= wave.perMinute; put += 1) {
            const charged = Math.min(wave.capacity, stored + put);
            if (damage > charged) continue;
            walk(minute + 1, charged - damage, used + put);
        }
    };
    walk(1, 0, 0);
    return best;
};

/** Оптимальная раскладка целиком — нужна тестам, чтобы сыграть «на три звезды». */
const optimalTiles = (wave: Wave): number[] => {
    const memo = new Map<string, number[] | null>();
    const walk = (minute: number, stored: number): number[] | null => {
        if (minute > wave.minutes) return [];
        const key = `${minute}:${stored}`;
        if (memo.has(key)) return memo.get(key)!;
        memo.set(key, null); // защита от повторного входа
        const damage = damageAt(wave, minute);
        let best: number[] | null = null;
        let bestCost = Infinity;
        for (let put = 0; put <= wave.perMinute; put += 1) {
            const charged = Math.min(wave.capacity, stored + put);
            if (damage > charged) continue;
            const tail = walk(minute + 1, charged - damage);
            if (tail === null) continue;
            const cost = put + tail.reduce((sum, value) => sum + value, 0);
            if (cost < bestCost) { bestCost = cost; best = [put, ...tail]; }
        }
        memo.set(key, best);
        return best;
    };
    const found = walk(1, 0);
    if (found === null) throw new Error(`волна ${wave.level_id} непроходима`);
    return found;
};

describe('minimumTiles', () => {
    it('совпадает с полным перебором на всех волнах', () => {
        for (const wave of INTEGRATOR_SHIELD_LEVELS) {
            expect(minimumTiles(wave)).toBe(bruteForceMin(wave));
        }
    });

    it('видит непроходимую волну', () => {
        // Удар на 1-й минуте сильнее, чем влезает плиток за одну минуту.
        expect(minimumTiles(spec({
            perMinute: 2, capacity: 10, hits: [{ minute: 1, damage: 5, label: 'У' }],
        }))).toBe(Infinity);
    });

    it('на одиночном ударе равен его силе', () => {
        expect(minimumTiles(spec({}))).toBe(5);
    });
});

// — Сборка волны —

describe('buildWave', () => {
    it('отвергает волну без ударов', () => {
        expect(() => buildWave(spec({ hits: [] }))).toThrow(/ударов нет/);
    });

    it('отвергает удар вне волны и удары не по порядку', () => {
        expect(() => buildWave(spec({ hits: [{ minute: 9, damage: 3, label: 'У' }] }))).toThrow(/вне волны/);
        expect(() => buildWave(spec({
            hits: [{ minute: 3, damage: 2, label: 'А' }, { minute: 2, damage: 2, label: 'Б' }],
        }))).toThrow(/не по порядку/);
    });

    it('отвергает удар сильнее ёмкости накопителя', () => {
        expect(() => buildWave(spec({ capacity: 4 }))).toThrow(/ёмкости накопителя/);
    });

    it('отвергает непроходимую волну', () => {
        expect(() => buildWave(spec({
            perMinute: 2, hits: [{ minute: 1, damage: 5, label: 'У' }],
        }))).toThrow(/непроходима/);
    });

    it('отвергает волну, вынуждающую терять энергию впустую', () => {
        // Два удара по 5 подряд при ёмкости 5 и трёх плитках в минуту: ко
        // второму удару часть заряда обязана утечь.
        expect(() => buildWave(spec({
            minutes: 6, perMinute: 3, capacity: 5,
            hits: [{ minute: 5, damage: 5, label: 'А' }, { minute: 6, damage: 5, label: 'Б' }],
        }))).toThrow(/непроходима|впустую/);
    });

    it('отвергает запас плиток, равный оптимуму', () => {
        expect(() => buildWave(spec({ budget: 5 }))).toThrow(/ошибиться негде/);
    });

    it('со второго тира требует, чтобы «всё с первой минуты» проваливалось', () => {
        expect(() => buildWave(spec({ tier: 2 }))).toThrow(/ни на что не влияет/);
    });

    it('собирает корректную волну', () => {
        const wave = buildWave(spec({}));
        expect(wave.par).toBe(5);
        expect(wave.totalDamage).toBe(5);
    });
});

// — Уровни —

describe('уровни', () => {
    it('все пять собираются', () => {
        expect(INTEGRATOR_SHIELD_LEVELS).toHaveLength(5);
        expect(INTEGRATOR_SHIELD_LEVELS.map((l) => l.level_id))
            .toEqual(['is-1', 'is-2', 'is-3', 'is-4', 'is-5']);
    });

    it('id уникальны, а спеки и собранные волны не разъехались', () => {
        expect(new Set(INTEGRATOR_SHIELD_SPECS.map((s) => s.level_id)).size)
            .toBe(INTEGRATOR_SHIELD_SPECS.length);
        expect(INTEGRATOR_SHIELD_LEVELS.map((l) => l.title))
            .toEqual(INTEGRATOR_SHIELD_SPECS.map((s) => s.title));
    });

    it('оптимум равен суммарному урону — ни одна плитка не пропадает зря', () => {
        for (const wave of INTEGRATOR_SHIELD_LEVELS) {
            expect(wave.par).toBe(wave.totalDamage);
            expect(wave.par).toBe(minimumTiles(wave));
        }
    });

    it('запаса плиток хватает с зазором, но не бесконечно', () => {
        for (const wave of INTEGRATOR_SHIELD_LEVELS) {
            expect(wave.budget).toBeGreaterThan(wave.par);
            expect(wave.budget).toBeLessThan(wave.par + wave.minutes * wave.perMinute);
        }
    });

    it('со второго тира «залей всё с первой минуты» проваливается', () => {
        for (const wave of INTEGRATOR_SHIELD_LEVELS) {
            const naive = simulate(wave, frontLoaded(wave, wave.par));
            if (wave.tier >= 2) expect(naive.leak).toBeGreaterThan(0);
            else expect(naive.leak).toBe(0);
        }
    });

    it('оптимальная раскладка существует и проходит волну без пробоя', () => {
        for (const wave of INTEGRATOR_SHIELD_LEVELS) {
            const tiles = optimalTiles(wave);
            const outcome = simulate(wave, tiles);
            expect(outcome.leak).toBe(0);
            expect(outcome.used).toBe(wave.par);
            expect(outcome.overflow).toBe(0); // оптимум ничего не теряет
            expect(tiles.every((value) => value <= wave.perMinute)).toBe(true);
        }
    });

    it('ёмкость накопителя нигде не мешает оптимальной игре', () => {
        for (const wave of INTEGRATOR_SHIELD_LEVELS) {
            const { chargedAt } = simulate(wave, optimalTiles(wave));
            expect(Math.max(...chargedAt)).toBeLessThanOrEqual(wave.capacity);
        }
    });

    it('getLevelById находит волну и молчит про несуществующую', () => {
        expect(getLevelById('is-3')?.title).toBe('Впритык');
        expect(getLevelById('is-99')).toBeUndefined();
    });
});

// — Движок —

const wave1 = INTEGRATOR_SHIELD_LEVELS[0];
const wave3 = INTEGRATOR_SHIELD_LEVELS[2];

const solve = (wave: Wave): ShieldRun => {
    let run = createRun(wave);
    optimalTiles(wave).forEach((count, index) => {
        run = setTiles(wave, run, index + 1, count);
    });
    return run;
};

describe('setTiles', () => {
    it('ставит плитки и считает запас', () => {
        const run = setTiles(wave1, createRun(wave1), 2, 3);
        expect(run.tiles[1]).toBe(3);
        expect(tilesUsed(run)).toBe(3);
        expect(tilesLeft(wave1, run)).toBe(wave1.budget - 3);
    });

    it('не пускает больше, чем влезает в минуту', () => {
        const run = createRun(wave1);
        expect(setTiles(wave1, run, 1, wave1.perMinute + 1)).toBe(run);
        expect(setTiles(wave1, run, 1, -1)).toBe(run);
    });

    it('не пускает за выданный запас', () => {
        let run = createRun(wave1); // budget 9, perMinute 3
        run = setTiles(wave1, run, 1, 3);
        run = setTiles(wave1, run, 2, 3);
        run = setTiles(wave1, run, 3, 3);
        expect(tilesUsed(run)).toBe(9);
        expect(setTiles(wave1, run, 4, 1)).toBe(run);
        // Но снять и переставить можно.
        run = setTiles(wave1, run, 1, 0);
        expect(setTiles(wave1, run, 4, 3).tiles[3]).toBe(3);
    });

    it('молчит на минуте вне волны и после прокрутки', () => {
        const run = createRun(wave1);
        expect(setTiles(wave1, run, 0, 1)).toBe(run);
        expect(setTiles(wave1, run, 99, 1)).toBe(run);
        const done = reveal(run);
        expect(setTiles(wave1, done, 1, 1)).toBe(done);
    });
});

describe('toggleCell', () => {
    it('добирает столбик до нажатой клетки', () => {
        const run = toggleCell(wave1, createRun(wave1), 2, 3);
        expect(run.tiles[1]).toBe(3);
    });

    it('повторный клик по верхней клетке снимает её', () => {
        let run = toggleCell(wave1, createRun(wave1), 2, 3);
        run = toggleCell(wave1, run, 2, 3);
        expect(run.tiles[1]).toBe(2);
    });

    it('клик ниже верхушки опускает столбик', () => {
        let run = toggleCell(wave1, createRun(wave1), 2, 3);
        run = toggleCell(wave1, run, 2, 1);
        expect(run.tiles[1]).toBe(1);
    });
});

describe('survivedUntil', () => {
    it('доводит до конца волны, когда пробоя нет', () => {
        expect(survivedUntil(wave1, solve(wave1))).toBe(wave1.minutes);
    });

    it('останавливается на первом пробое', () => {
        expect(survivedUntil(wave1, createRun(wave1))).toBe(wave1.hits[0].minute);
    });
});

describe('звёзды', () => {
    it('до прокрутки звёзд нет', () => {
        expect(starsForRun(wave1, solve(wave1))).toBe(0);
    });

    it('оптимальная раскладка — три звезды на каждой волне', () => {
        for (const wave of INTEGRATOR_SHIELD_LEVELS) {
            expect(starsForRun(wave, reveal(solve(wave)))).toBe(3);
        }
    });

    it('пробой не приносит звёзд', () => {
        expect(starsForRun(wave1, reveal(createRun(wave1)))).toBe(0);
    });

    it('лишние плитки в пределах зазора — две звезды, дальше одна', () => {
        // Волна с большим запасом: доложим лишние плитки в пустую минуту.
        const wave = INTEGRATOR_SHIELD_LEVELS[1]; // budget 18, par 15
        let run = solve(wave);
        const free = run.tiles.findIndex((count) => count === 0);
        run = setTiles(wave, run, free + 1, SLACK_TILES);
        expect(outcomeOf(wave, run).leak).toBe(0);
        expect(starsForRun(wave, reveal(run))).toBe(2);

        let more = solve(wave);
        more = setTiles(wave, more, free + 1, SLACK_TILES + 1);
        expect(starsForRun(wave, reveal(more))).toBe(1);
    });
});

describe('reveal', () => {
    it('замораживает раскладку', () => {
        const run = reveal(solve(wave3));
        expect(run.status).toBe('revealed');
        expect(setTiles(wave3, run, 1, 0)).toBe(run);
        expect(toggleCell(wave3, run, 1, 1)).toBe(run);
        expect(reveal(run)).toBe(run);
    });
});

describe('outcomeOf', () => {
    it('прогоняет ту же прокрутку, что и simulate', () => {
        const run = solve(wave3);
        expect(outcomeOf(wave3, run)).toEqual(simulate(wave3, run.tiles));
    });
});
