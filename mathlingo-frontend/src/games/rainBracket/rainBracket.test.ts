import { describe, expect, it } from 'vitest';
import {
    buildSeason, classify, optionsFor, pieceWidth, tightestHigh, tightestLow, tightWidth,
    trueIntegral, type SeasonSpec,
} from './season';
import { RAIN_BRACKET_LEVELS, RAIN_BRACKET_SPECS, getLevelById } from './levels';
import {
    bestWidthForLayout, bracket, createRun, isGuaranteed, looseness, piecesOf, reveal,
    starsForRun, stepBound, toggleSplit, usedExtras, violations, SLACK_RATIO,
    type BracketRun,
} from './engine';
import type { Season } from './season';

const baseSpec: SeasonSpec = {
    level_id: 'test',
    title: 'Проверочный',
    tier: 1,
    story: '',
    hours: 4,
    step: 2,
    intensity: [0, 1, 2, 3, 4],
    ceiling: 10,
    extras: 0,
};

const spec = (patch: Partial<SeasonSpec>): SeasonSpec => ({ ...baseSpec, ...patch });

// — Форма участка —

describe('classify', () => {
    it('различает четыре формы', () => {
        expect(classify([1, 2, 4], 0, 2)).toBe('up');
        expect(classify([4, 2, 1], 0, 2)).toBe('down');
        expect(classify([1, 5, 2], 0, 2)).toBe('peak');
        expect(classify([5, 1, 4], 0, 2)).toBe('dip');
    });

    it('считает ровные участки нечитаемыми', () => {
        expect(() => classify([3, 3, 3], 0, 2)).toThrow(/ровный/);
    });

    it('не пропускает два поворота — подсказка перестала бы описывать участок', () => {
        expect(() => classify([1, 5, 1, 5], 0, 3)).toThrow(/направление/);
    });

    it('нули внутри монотонного участка не считаются поворотом', () => {
        expect(classify([1, 1, 3], 0, 2)).toBe('up');
    });
});

describe('trueIntegral', () => {
    it('считает трапеции по часовой сетке', () => {
        expect(trueIntegral([0, 2])).toBe(1);
        expect(trueIntegral([0, 1, 2, 4, 6, 9, 12, 14, 15])).toBe(55.5);
    });

    it('на постоянном дожде даёт «интенсивность × время»', () => {
        expect(trueIntegral([3, 3, 3, 3])).toBe(9);
    });
});

describe('optionsFor', () => {
    it('всегда содержит ноль и потолок и не повторяется', () => {
        const options = optionsFor(spec({ intensity: [0, 1, 2, 3, 4] }), 0, 2);
        expect(options).toEqual([0, 2, 10]);
    });
});

// — Сборка сезона —

describe('buildSeason', () => {
    it('отвергает нечётную ширину участка — замер посередине попал бы между часами', () => {
        expect(() => buildSeason(spec({ hours: 3, step: 3, intensity: [0, 1, 2, 3] }))).toThrow(/чётная/);
    });

    it('отвергает длительность, не кратную участку', () => {
        expect(() => buildSeason(spec({ hours: 5, step: 2, intensity: [0, 1, 2, 3, 4, 5] }))).toThrow(/не делятся/);
    });

    it('отвергает несовпадение числа замеров и часов', () => {
        expect(() => buildSeason(spec({ intensity: [0, 1, 2] }))).toThrow(/замеров/);
    });

    it('отвергает дробную и отрицательную интенсивность', () => {
        expect(() => buildSeason(spec({ intensity: [0, 1.5, 2, 3, 4] }))).toThrow(/целые/);
        expect(() => buildSeason(spec({ intensity: [0, -1, 2, 3, 4] }))).toThrow(/целые/);
    });

    it('отвергает потолок не выше самого сильного дождя', () => {
        expect(() => buildSeason(spec({ ceiling: 4 }))).toThrow(/шкала дождемера/);
    });

    it('отвергает больше замеров, чем участков', () => {
        expect(() => buildSeason(spec({ extras: 2 }))).toThrow(/дополнительных замеров/);
    });

    it('отвергает участок с двумя поворотами', () => {
        expect(() => buildSeason(spec({
            hours: 4, step: 4, intensity: [0, 5, 1, 6, 2],
        }))).toThrow(/направление/);
    });

    it('отвергает поворот не посередине участка', () => {
        // Пик на 3-м часу при участке 0–4 ч: замер на 2-м часу оставит правую
        // половину немонотонной, и «разрежь и посмотри» перестанет работать.
        expect(() => buildSeason(spec({
            hours: 4, step: 4, intensity: [0, 2, 4, 9, 5],
        }))).toThrow(/не монотонна|не попадает/);
    });

    it('отвергает ровный участок', () => {
        expect(() => buildSeason(spec({ intensity: [2, 2, 2, 3, 4] }))).toThrow(/ровный/);
    });

    it('собирает корректный сезон и считает вилку', () => {
        const season = buildSeason(spec({}));
        expect(season.segments).toHaveLength(2);
        expect(season.segments.map((s) => s.shape)).toEqual(['up', 'up']);
        expect(season.truth).toBe(8);
        expect(season.parLow).toBe((0 + 2) * 2);
        expect(season.parHigh).toBe((2 + 4) * 2);
        expect(season.par).toBe(8);
    });
});

// — Границы —

describe('tightestLow / tightestHigh', () => {
    it('дают гарантированные границы на каждом куске каждого сезона', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            for (const segment of season.segments) {
                for (const piece of [segment.whole, ...segment.halves]) {
                    expect(tightestLow(piece)).toBeLessThanOrEqual(piece.trueLo);
                    expect(tightestHigh(piece)).toBeGreaterThanOrEqual(piece.trueHi);
                }
            }
        }
    });

    it('дают САМЫЕ тесные из гарантированных — ни один вариант не лучше', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            for (const segment of season.segments) {
                for (const piece of [segment.whole, ...segment.halves]) {
                    const low = tightestLow(piece);
                    const high = tightestHigh(piece);
                    for (const option of piece.options) {
                        if (option <= piece.trueLo) expect(option).toBeLessThanOrEqual(low);
                        if (option >= piece.trueHi) expect(option).toBeGreaterThanOrEqual(high);
                    }
                }
            }
        }
    });

    it('на монотонном участке границы — это крайние замеры', () => {
        const season = buildSeason(spec({}));
        const piece = season.segments[0].whole;
        expect(tightestLow(piece)).toBe(season.intensity[0]);
        expect(tightestHigh(piece)).toBe(season.intensity[2]);
    });

    it('на участке с пиком сверху гарантирует только потолок', () => {
        const season = buildSeason(spec({ hours: 2, step: 2, intensity: [3, 9, 3], ceiling: 12 }));
        const piece = season.segments[0].whole;
        expect(season.segments[0].shape).toBe('peak');
        expect(tightestLow(piece)).toBe(3);
        expect(tightestHigh(piece)).toBe(12);
    });

    it('на участке с затишьем снизу гарантирует только ноль', () => {
        const season = buildSeason(spec({ hours: 2, step: 2, intensity: [7, 2, 5], ceiling: 12 }));
        const piece = season.segments[0].whole;
        expect(season.segments[0].shape).toBe('dip');
        expect(tightestLow(piece)).toBe(0);
        expect(tightestHigh(piece)).toBe(7);
    });
});

describe('замер посередине', () => {
    it('на монотонном участке сужает вилку ровно вдвое', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            for (const segment of season.segments) {
                if (segment.shape !== 'up' && segment.shape !== 'down') continue;
                const halves = tightWidth(segment.halves[0]) + tightWidth(segment.halves[1]);
                expect(halves * 2).toBe(tightWidth(segment.whole));
            }
        }
    });

    it('на участке с поворотом убирает зависимость от потолка и от нуля', () => {
        // Пока поворот спрятан внутри, сверху (или снизу) гарантирует только
        // шкала дождемера — цена этой гарантии зависит от того, как высоко её
        // повесили. После замера границами снова становятся сами замеры.
        let checked = 0;
        for (const season of RAIN_BRACKET_LEVELS) {
            for (const segment of season.segments) {
                if (segment.shape === 'peak') {
                    expect(tightestHigh(segment.whole)).toBe(season.ceiling);
                    for (const half of segment.halves) expect(tightestHigh(half)).toBeLessThan(season.ceiling);
                    checked += 1;
                }
                if (segment.shape === 'dip') {
                    expect(tightestLow(segment.whole)).toBe(0);
                    for (const half of segment.halves) expect(tightestLow(half)).toBeGreaterThan(0);
                    checked += 1;
                }
            }
        }
        expect(checked).toBeGreaterThan(0);
    });
});

// — Честность уровней —

/** Независимый перебор: лучший расход замеров без всякой жадности. */
const bruteForcePar = (season: Season): number => {
    const widths = season.segments.map((segment) => ({
        whole: tightWidth(segment.whole),
        split: tightWidth(segment.halves[0]) + tightWidth(segment.halves[1]),
    }));
    let best = Infinity;
    const walk = (index: number, left: number, sum: number) => {
        if (index === widths.length) {
            best = Math.min(best, sum);
            return;
        }
        walk(index + 1, left, sum + widths[index].whole);
        if (left > 0) walk(index + 1, left - 1, sum + widths[index].split);
    };
    walk(0, season.extras, 0);
    return best;
};

describe('уровни', () => {
    it('все пять собираются', () => {
        expect(RAIN_BRACKET_LEVELS).toHaveLength(5);
        expect(RAIN_BRACKET_LEVELS.map((l) => l.level_id)).toEqual(['rb-1', 'rb-2', 'rb-3', 'rb-4', 'rb-5']);
    });

    it('id уникальны, а спеки и собранные сезоны не разъехались', () => {
        expect(new Set(RAIN_BRACKET_SPECS.map((s) => s.level_id)).size).toBe(RAIN_BRACKET_SPECS.length);
        expect(RAIN_BRACKET_LEVELS.map((l) => l.title)).toEqual(RAIN_BRACKET_SPECS.map((s) => s.title));
    });

    it('par совпадает с полным перебором расстановок замеров', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            expect(season.par).toBe(bruteForcePar(season));
        }
    });

    it('истина строго внутри лучшей вилки', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            expect(season.parLow).toBeLessThan(season.truth);
            expect(season.truth).toBeLessThan(season.parHigh);
            expect(season.parHigh - season.parLow).toBe(season.par);
        }
    });

    it('в каждом сезоне есть чему учиться: вилка по умолчанию заметно шире лучшей', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            const start = bracket(season, createRun(season)).width;
            expect(start).toBeGreaterThan(season.par * SLACK_RATIO);
        }
    });

    it('со второго сезона появляются замеры, со третьего — повороты внутри участка', () => {
        expect(RAIN_BRACKET_LEVELS[0].extras).toBe(0);
        expect(RAIN_BRACKET_LEVELS[1].extras).toBe(1);
        const shapes = RAIN_BRACKET_LEVELS.map((l) => l.segments.map((s) => s.shape));
        expect(shapes[0].every((s) => s === 'up')).toBe(true);
        expect(shapes[1].every((s) => s === 'down')).toBe(true);
        expect(shapes[2]).toContain('peak');
        expect(shapes[3]).toContain('dip');
        expect(shapes[4]).toContain('peak');
        expect(shapes[4]).toContain('dip');
    });

    it('getLevelById находит сезон и молчит про несуществующий', () => {
        expect(getLevelById('rb-3')?.title).toBe('Шквал в середине');
        expect(getLevelById('rb-99')).toBeUndefined();
    });
});

// — Движок —

const season1 = RAIN_BRACKET_LEVELS[0];
const season2 = RAIN_BRACKET_LEVELS[1];
const season3 = RAIN_BRACKET_LEVELS[2];

/** Довести кусок до нужной границы через публичный stepBound. */
const setBound = (
    season: Season, run: BracketRun,
    index: number, half: number, bound: 'low' | 'high', target: number,
): BracketRun => {
    let current = run;
    for (let guard = 0; guard < 16; guard += 1) {
        const piece = piecesOf(season, current, index)[half];
        const now = bound === 'low' ? current.picks[index].low[half] : current.picks[index].high[half];
        if (now === target) return current;
        const delta = piece.options.indexOf(target) > piece.options.indexOf(now) ? 1 : -1;
        const next = stepBound(season, current, index, half, bound, delta);
        if (next === current) return current;
        current = next;
    }
    return current;
};

/** Идеальный заход: лучшие замеры и самые тесные границы. */
const solve = (season: Season): BracketRun => {
    let run = createRun(season);
    const order = season.segments
        .map((segment) => ({
            index: segment.index,
            gain: tightWidth(segment.whole) - tightWidth(segment.halves[0]) - tightWidth(segment.halves[1]),
        }))
        .sort((a, b) => b.gain - a.gain)
        .slice(0, season.extras);
    for (const entry of order) run = toggleSplit(season, run, entry.index);

    season.segments.forEach((_, index) => {
        piecesOf(season, run, index).forEach((piece, half) => {
            // Сначала верхнюю вниз, потом нижнюю вверх: нижняя не должна
            // упереться в ещё не сдвинутую верхнюю.
            run = setBound(season, run, index, half, 'high', tightestHigh(piece));
            run = setBound(season, run, index, half, 'low', tightestLow(piece));
        });
    });
    return run;
};

describe('createRun', () => {
    it('стартует с самой широкой, но гарантированной вилки', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            const run = createRun(season);
            expect(isGuaranteed(season, run)).toBe(true);
            expect(bracket(season, run)).toEqual({
                low: 0, high: season.ceiling * season.hours, width: season.ceiling * season.hours,
            });
            expect(usedExtras(run)).toBe(0);
        }
    });
});

describe('stepBound', () => {
    it('двигает границу по списку вариантов', () => {
        const run = stepBound(season1, createRun(season1), 0, 0, 'high', -1);
        const options = season1.segments[0].whole.options;
        expect(run.picks[0].high[0]).toBe(options[options.length - 2]);
    });

    it('упирается в края списка, а не уходит за них', () => {
        const run = createRun(season1);
        expect(stepBound(season1, run, 0, 0, 'low', -1)).toBe(run);
        expect(stepBound(season1, run, 0, 0, 'high', 1)).toBe(run);
    });

    it('не даёт нижней границе перепрыгнуть верхнюю', () => {
        let run = createRun(season1);
        run = setBound(season1, run, 0, 0, 'high', 0);
        expect(run.picks[0].high[0]).toBe(0);
        expect(stepBound(season1, run, 0, 0, 'low', 1)).toBe(run);
    });

    it('молчит на несуществующем участке и после прокрутки', () => {
        const run = createRun(season1);
        expect(stepBound(season1, run, 99, 0, 'low', 1)).toBe(run);
        expect(stepBound(season1, run, 0, 5, 'low', 1)).toBe(run);
        const done = reveal(run);
        expect(stepBound(season1, done, 0, 0, 'high', -1)).toBe(done);
    });
});

describe('toggleSplit', () => {
    it('не даёт поставить больше замеров, чем есть', () => {
        const run = createRun(season1); // extras = 0
        expect(toggleSplit(season1, run, 0)).toBe(run);
    });

    it('ставит замер и делит участок на два куска', () => {
        const run = toggleSplit(season2, createRun(season2), 0);
        expect(usedExtras(run)).toBe(1);
        expect(piecesOf(season2, run, 0)).toHaveLength(2);
        expect(toggleSplit(season2, run, 1)).toBe(run); // запас исчерпан
    });

    it('снятый замер возвращается в запас', () => {
        let run = toggleSplit(season2, createRun(season2), 0);
        run = toggleSplit(season2, run, 0);
        expect(usedExtras(run)).toBe(0);
        expect(piecesOf(season2, run, 0)).toHaveLength(1);
    });

    it('не ломает гарантию ни при постановке, ни при снятии', () => {
        let run = solve(season3);
        expect(isGuaranteed(season3, run)).toBe(true);
        const split = season3.segments.findIndex((_, i) => run.picks[i].split);
        run = toggleSplit(season3, run, split);
        expect(isGuaranteed(season3, run)).toBe(true);
        run = toggleSplit(season3, run, split);
        expect(isGuaranteed(season3, run)).toBe(true);
    });
});

describe('вилка и гарантия', () => {
    it('гарантированная вилка всегда накрывает истину — на всех сезонах', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            const run = solve(season);
            expect(isGuaranteed(season, run)).toBe(true);
            const { low, high, width } = bracket(season, run);
            expect(low).toBeLessThanOrEqual(season.truth);
            expect(high).toBeGreaterThanOrEqual(season.truth);
            expect(width).toBe(season.par);
        }
    });

    it('любая гарантированная расстановка накрывает истину — перебор случайных', () => {
        // Свой генератор с фиксированным семенем: тест обязан быть повторяемым.
        let seed = 20260801;
        const rand = () => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return seed / 2147483648;
        };
        for (const season of RAIN_BRACKET_LEVELS) {
            for (let attempt = 0; attempt < 60; attempt += 1) {
                let run = createRun(season);
                season.segments.forEach((_, index) => {
                    if (rand() < 0.4) run = toggleSplit(season, run, index);
                });
                season.segments.forEach((_, index) => {
                    piecesOf(season, run, index).forEach((piece, half) => {
                        const high = piece.options[Math.floor(rand() * piece.options.length)];
                        const low = piece.options[Math.floor(rand() * piece.options.length)];
                        run = setBound(season, run, index, half, 'high', high);
                        run = setBound(season, run, index, half, 'low', low);
                    });
                });
                const { low, high } = bracket(season, run);
                if (isGuaranteed(season, run)) {
                    expect(low).toBeLessThanOrEqual(season.truth);
                    expect(high).toBeGreaterThanOrEqual(season.truth);
                }
            }
        }
    });

    it('видит нарушение сверху на участке со шквалом', () => {
        const peak = season3.segments.findIndex((s) => s.shape === 'peak');
        let run = createRun(season3);
        run = setBound(season3, run, peak, 0, 'high', season3.intensity[season3.segments[peak].from]);
        const found = violations(season3, run);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({ segment: peak, kind: 'high', actual: 14 });
        expect(isGuaranteed(season3, run)).toBe(false);
    });

    it('видит нарушение снизу на участке с затишьем', () => {
        const season = RAIN_BRACKET_LEVELS[3];
        const dip = season.segments.findIndex((s) => s.shape === 'dip');
        let run = createRun(season);
        run = setBound(season, run, dip, 0, 'low', season.intensity[season.segments[dip].from]);
        const found = violations(season, run);
        expect(found.some((v) => v.kind === 'low' && v.segment === dip)).toBe(true);
    });

    it('без замера шквал перекрывается только потолком, с замером — самими замерами', () => {
        const index = season3.segments.findIndex((s) => s.shape === 'peak');
        const segment = season3.segments[index];

        // Без замера всё, что ниже потолка, гарантии не даёт.
        let run = createRun(season3);
        for (const option of segment.whole.options) {
            if (option >= season3.ceiling) continue;
            run = setBound(season3, run, index, 0, 'high', option);
            expect(isGuaranteed(season3, run)).toBe(false);
        }

        // С замером хватает самого замера в середине — и вилка уже.
        const wide = bracket(season3, createRun(season3)).width;
        run = toggleSplit(season3, createRun(season3), index);
        piecesOf(season3, run, index).forEach((piece, half) => {
            run = setBound(season3, run, index, half, 'high', tightestHigh(piece));
        });
        expect(isGuaranteed(season3, run)).toBe(true);
        expect(bracket(season3, run).width).toBeLessThan(wide);
    });
});

describe('looseness и bestWidthForLayout', () => {
    it('идеальный заход не оставляет запаса', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            const run = solve(season);
            expect(looseness(season, run)).toBe(0);
            expect(bestWidthForLayout(season, run)).toBe(season.par);
        }
    });

    it('каждая недотянутая граница добавляет единицу', () => {
        const run = solve(season1);
        expect(looseness(season1, run)).toBe(0);
        expect(looseness(season1, stepBound(season1, run, 0, 0, 'high', 1))).toBe(1);
    });

    it('стартовая расстановка недотянута почти везде', () => {
        expect(looseness(season1, createRun(season1))).toBeGreaterThan(season1.segments.length);
    });

    it('bestWidthForLayout считает лучшее ПРИ ТЕКУЩИХ замерах, а не вообще', () => {
        const run = createRun(season2); // замер не поставлен
        expect(bestWidthForLayout(season2, run)).toBeGreaterThan(season2.par);
    });
});

describe('звёзды', () => {
    it('до прокрутки звёзд нет', () => {
        expect(starsForRun(season1, solve(season1))).toBe(0);
    });

    it('идеальная вилка — три звезды', () => {
        for (const season of RAIN_BRACKET_LEVELS) {
            expect(starsForRun(season, reveal(solve(season)))).toBe(3);
        }
    });

    it('негарантированная вилка не приносит звёзд, даже если случайно накрыла истину', () => {
        const peak = season3.segments.findIndex((s) => s.shape === 'peak');
        let run = solve(season3);
        run = toggleSplit(season3, run, peak); // снимаем замер
        run = setBound(season3, run, peak, 0, 'high', 10); // 10 < пик 14
        const { low, high } = bracket(season3, run);
        expect(low).toBeLessThanOrEqual(season3.truth);
        expect(high).toBeGreaterThanOrEqual(season3.truth); // истину накрыли
        expect(isGuaranteed(season3, run)).toBe(false);
        expect(starsForRun(season3, reveal(run))).toBe(0); // и всё равно ноль
    });

    it('стартовая вилка гарантирована, но широка — одна звезда', () => {
        expect(starsForRun(season1, reveal(createRun(season1)))).toBe(1);
    });

    it('вилка в пределах полуторного запаса — две звезды', () => {
        // Отдельный сезон: на боевых уровнях один шаг границы сразу уводит к
        // потолку, и мягкого промаха на них просто не бывает.
        const season = buildSeason(spec({}));
        let run = solve(season);
        expect(bracket(season, run).width).toBe(season.par); // 8
        run = stepBound(season, run, 1, 0, 'low', -1); // 2 → 0 на втором участке
        const width = bracket(season, run).width;
        expect(width).toBe(season.par * SLACK_RATIO);
        expect(starsForRun(season, reveal(run))).toBe(2);
    });

    it('шире полутора par — одна звезда', () => {
        const season = buildSeason(spec({}));
        let run = solve(season);
        run = stepBound(season, run, 0, 0, 'high', 1); // 2 → 10, потолок
        expect(bracket(season, run).width).toBeGreaterThan(season.par * SLACK_RATIO);
        expect(starsForRun(season, reveal(run))).toBe(1);
    });
});

describe('reveal', () => {
    it('замораживает правки — иначе вилку подогнали бы под увиденную истину', () => {
        const run = reveal(solve(season2));
        expect(run.status).toBe('revealed');
        expect(toggleSplit(season2, run, 0)).toBe(run);
        expect(stepBound(season2, run, 0, 0, 'low', -1)).toBe(run);
        expect(reveal(run)).toBe(run);
    });
});

describe('pieceWidth', () => {
    it('умножает разницу границ на длительность куска', () => {
        const piece = season1.segments[0].whole;
        expect(pieceWidth(piece, 2, 5)).toBe(3 * (piece.to - piece.from));
    });
});
