// src/games/velocityRun/velocityRun.test.ts
import { describe, expect, it } from 'vitest';
import {
    buildTrack, checkProfile, countSolutions, defaultProfile, isSolved,
    parFor, pathSeries, MAX_SMOOTH_STEP,
    type TrackSpec,
} from './track';
import {
    bumpSpeed, createRun, isReady, launch, reachableSegments, setSpeed,
    starsForRun, violations, SLACK_FOR_TWO_STARS,
} from './engine';
import { VELOCITY_RUN_LEVELS, VELOCITY_RUN_SPECS, getLevelById } from './levels';

/** Простейший корректный маршрут: разгон-тишина-доезд. Решение [3, 1, 2]. */
const simple = (): TrackSpec => ({
    level_id: 'test-1',
    title: 'Тест',
    tier: 1,
    story: '',
    segments: 3,
    speeds: [0, 1, 2, 3],
    finish: 6,
    maxPath: 12,
    radars: [{ at: 2, lo: 0, hi: 1, label: 'Тихая улица' }],
    checkpoints: [{ at: 2, path: 4, label: 'Клиент' }],
    smooth: [],
});

/**
 * Независимый перебор ВСЕХ профилей без отсечений — эталон для проверки
 * отсечений в solutionsOf. Если оптимизация что-то съест, эти два числа
 * разойдутся.
 */
const bruteForceSolutions = (spec: TrackSpec): number[][] => {
    const all: number[][] = [];
    const profile: number[] = [];
    const walk = (index: number) => {
        if (index > spec.segments) {
            if (isSolved(spec, profile)) all.push([...profile]);
            return;
        }
        for (const speed of spec.speeds) {
            profile[index - 1] = speed;
            walk(index + 1);
        }
        profile.length = index - 1;
    };
    walk(1);
    return all;
};

describe('pathSeries', () => {
    it('накапливает путь и всегда начинается с нуля', () => {
        expect(pathSeries([3, 1, 2])).toEqual([0, 3, 4, 6]);
    });

    it('на пустом профиле даёт только старт', () => {
        expect(pathSeries([])).toEqual([0]);
    });

    it('понимает отрицательную скорость как движение назад', () => {
        expect(pathSeries([3, -2, 1])).toEqual([0, 3, 1, 2]);
    });
});

describe('checkProfile', () => {
    it('на решении не находит ничего', () => {
        expect(checkProfile(simple(), [3, 1, 2])).toEqual([]);
    });

    it('ловит радар и называет участок', () => {
        const found = checkProfile(simple(), [3, 3, 0]);
        const radar = found.find((v) => v.kind === 'radar');
        expect(radar?.at).toBe(2);
        expect(radar?.message).toContain('Тихая улица');
    });

    it('ловит клиента по значению пути, а не по скорости', () => {
        // Скорости в норме, но к концу 2-й секунды путь 3, а не 4.
        const found = checkProfile(simple(), [3, 0, 3]);
        expect(found.some((v) => v.kind === 'checkpoint' && v.at === 2)).toBe(true);
    });

    it('ловит недоезд до финиша', () => {
        const found = checkProfile(simple(), [3, 1, 0]);
        expect(found.some((v) => v.kind === 'finish')).toBe(true);
    });

    it('ловит выход за коридор', () => {
        const spec = { ...simple(), maxPath: 3, checkpoints: [], radars: [] };
        const found = checkProfile(spec, [3, 3, 0]);
        expect(found.some((v) => v.kind === 'corridor' && v.at === 2)).toBe(true);
    });

    it('ловит путь, ушедший в минус', () => {
        const spec: TrackSpec = { ...simple(), speeds: [-3, 0, 3], radars: [], checkpoints: [] };
        const found = checkProfile(spec, [-3, 3, 6]);
        expect(found.some((v) => v.kind === 'corridor' && v.at === 1)).toBe(true);
    });

    it('наледь считается от нуля на первом участке — курьер стоит на месте', () => {
        const spec = { ...simple(), smooth: [1], radars: [], checkpoints: [] };
        expect(checkProfile(spec, [3, 3, 0]).some((v) => v.kind === 'smooth' && v.at === 1)).toBe(true);
        expect(checkProfile(spec, [1, 2, 3]).some((v) => v.kind === 'smooth')).toBe(false);
    });

    it('наледь допускает ровно шаг MAX_SMOOTH_STEP', () => {
        const spec = { ...simple(), smooth: [2], radars: [], checkpoints: [] };
        const ok = [1, 1 + MAX_SMOOTH_STEP, 4 - MAX_SMOOTH_STEP];
        expect(checkProfile(spec, ok).some((v) => v.kind === 'smooth')).toBe(false);
        expect(checkProfile(spec, [1, 1 + MAX_SMOOTH_STEP + 1, 0]).some((v) => v.kind === 'smooth')).toBe(true);
    });

    it('возвращает нарушения по порядку движения — первое обрывает заезд', () => {
        const spec = { ...simple(), radars: [{ at: 3, lo: 0, hi: 0, label: 'Стоп' }] };
        const found = checkProfile(spec, [0, 0, 3]);
        expect(found[0].at).toBeLessThanOrEqual(found[found.length - 1].at);
        expect(found[0].kind).toBe('checkpoint');
    });
});

describe('countSolutions', () => {
    it('совпадает с полным перебором на маршруте с единственным решением', () => {
        const spec = simple();
        expect(bruteForceSolutions(spec)).toEqual([[3, 1, 2]]);
        expect(countSolutions(spec)).toBe(1);
    });

    it('совпадает с полным перебором там, где решений много', () => {
        const spec: TrackSpec = { ...simple(), radars: [], checkpoints: [] };
        expect(bruteForceSolutions(spec).length).toBeGreaterThan(1);
        expect(countSolutions(spec, 99)).toBe(bruteForceSolutions(spec).length);
    });

    it('отсечения не съедают решения с задним ходом', () => {
        const spec: TrackSpec = {
            ...simple(),
            speeds: [-2, -1, 0, 1, 2, 3],
            segments: 4,
            finish: 4,
            radars: [],
            checkpoints: [{ at: 2, path: 6, label: 'Клиент' }],
        };
        expect(countSolutions(spec, 999)).toBe(bruteForceSolutions(spec).length);
    });

    it('видит отсутствие решений', () => {
        expect(countSolutions({ ...simple(), finish: 99 })).toBe(0);
    });
});

describe('buildTrack', () => {
    it('собирает маршрут и считает эталон ходов', () => {
        const track = buildTrack(simple());
        expect(track.solution).toEqual([3, 1, 2]);
        expect(track.par).toBe(6);
    });

    it('отказывается собирать неразрешимый маршрут', () => {
        expect(() => buildTrack({ ...simple(), finish: 99 })).toThrow(/ни один профиль/);
    });

    it('отказывается собирать подбираемый маршрут', () => {
        expect(() => buildTrack({ ...simple(), radars: [], checkpoints: [] })).toThrow(/больше одного/);
    });

    it('отказывается собирать маршрут, уже пройденный стартовым профилем', () => {
        const spec: TrackSpec = {
            ...simple(), finish: 0, radars: [], checkpoints: [],
            speeds: [0, 1], segments: 1, maxPath: 5,
        };
        expect(() => buildTrack(spec)).toThrow(/стартовый профиль уже верный/);
    });

    it('требует отсортированную палитру — иначе ▲ ведёт вниз', () => {
        expect(() => buildTrack({ ...simple(), speeds: [3, 0, 1, 2] })).toThrow(/не отсортирована/);
    });
});

describe('parFor', () => {
    it('считает расстояние по палитре, а не разницу скоростей', () => {
        // Палитра [-2,-1,0,1,2,3], старт 0 (индекс 2): до -2 два шага вниз.
        const spec: TrackSpec = { ...simple(), speeds: [-2, -1, 0, 1, 2, 3], segments: 2 };
        expect(parFor(spec, [-2, 3])).toBe(2 + 3);
    });

    it('на стартовом профиле равен нулю', () => {
        const spec = simple();
        expect(parFor(spec, defaultProfile(spec))).toBe(0);
    });
});

describe('engine', () => {
    const track = buildTrack(simple());

    it('стартует со стоящего курьера и нулём ходов', () => {
        const run = createRun(track);
        expect(run.profile).toEqual([0, 0, 0]);
        expect(run.moves).toBe(0);
        expect(run.status).toBe('editing');
    });

    it('setSpeed списывает ходы по расстоянию в палитре', () => {
        const run = setSpeed(track, createRun(track), 0, 3);
        expect(run.profile[0]).toBe(3);
        expect(run.moves).toBe(3);
    });

    it('повторная установка той же скорости ничего не стоит и не меняет состояние', () => {
        const run = createRun(track);
        expect(setSpeed(track, run, 0, 0)).toBe(run);
    });

    it('setSpeed не принимает скорость вне палитры', () => {
        const run = createRun(track);
        expect(setSpeed(track, run, 0, 7)).toBe(run);
    });

    it('bumpSpeed упирается в края палитры, не тратя ход', () => {
        const run = createRun(track);
        expect(bumpSpeed(track, run, 0, -1)).toBe(run);
        const top = bumpSpeed(track, bumpSpeed(track, bumpSpeed(track, run, 0, 1), 0, 1), 0, 1);
        expect(top.profile[0]).toBe(3);
        expect(bumpSpeed(track, top, 0, 1)).toBe(top);
        expect(top.moves).toBe(3);
    });

    it('выбор из палитры стоит столько же, сколько путь стрелками', () => {
        const byArrows = [1, 1, 1].reduce((s, d) => bumpSpeed(track, s, 0, d), createRun(track));
        const byPalette = setSpeed(track, createRun(track), 0, 3);
        expect(byPalette.moves).toBe(byArrows.moves);
    });

    const solve = (state = createRun(track)) =>
        track.solution.reduce((s, speed, i) => setSpeed(track, s, i, speed), state);

    it('запуск верного профиля закрывает уровень', () => {
        const run = launch(track, solve());
        expect(run.status).toBe('done');
        expect(run.lastViolation).toBeNull();
        expect(run.launches).toBe(1);
    });

    it('запуск с нарушением не наказывает — уровень остаётся редактируемым', () => {
        const run = launch(track, createRun(track));
        expect(run.status).toBe('editing');
        expect(run.lastViolation).not.toBeNull();
        expect(run.moves).toBe(0);
    });

    it('правка участка снимает старый разбор', () => {
        const failed = launch(track, createRun(track));
        expect(setSpeed(track, failed, 0, 3).lastViolation).toBeNull();
    });

    it('после победы профиль больше не меняется', () => {
        const done = launch(track, solve());
        expect(setSpeed(track, done, 0, 0)).toBe(done);
        expect(launch(track, done)).toBe(done);
    });

    it('reachableSegments показывает, где обрывается заезд', () => {
        expect(reachableSegments(track, createRun(track))).toBe(2);
        expect(reachableSegments(track, solve())).toBe(track.segments);
    });

    it('isReady и violations согласованы', () => {
        expect(isReady(track, createRun(track))).toBe(false);
        expect(violations(track, createRun(track)).length).toBeGreaterThan(0);
        expect(isReady(track, solve())).toBe(true);
        expect(violations(track, solve())).toEqual([]);
    });

    it('три звезды — ровно за эталон ходов', () => {
        const run = launch(track, solve());
        expect(run.moves).toBe(track.par);
        expect(starsForRun(track, run)).toBe(3);
    });

    it('лишние ходы снимают звёзды по порогам', () => {
        // Каждая пара ▲▼ на первом участке возвращает профиль на место, но
        // стоит два хода — так набираем ровно нужный перебор.
        const wander = (pairs: number) => {
            let s = createRun(track);
            for (let i = 0; i < pairs; i += 1) {
                s = bumpSpeed(track, bumpSpeed(track, s, 0, 1), 0, -1);
            }
            return launch(track, solve(s));
        };

        const onePair = wander(1);
        expect(onePair.moves).toBe(track.par + SLACK_FOR_TWO_STARS);
        expect(starsForRun(track, onePair)).toBe(2);

        const twoPairs = wander(2);
        expect(twoPairs.moves).toBe(track.par + 2 * SLACK_FOR_TWO_STARS);
        expect(starsForRun(track, twoPairs)).toBe(1);
    });

    it('перебор ходов всегда набегает парами — за этим и порог в 2', () => {
        // Палитра одномерна: любой промах — это уход мимо цели и возврат,
        // то есть чётное число ходов. Порог SLACK_FOR_TWO_STARS = 2 поэтому
        // означает ровно «одна ошибка прощается».
        const overshoot = launch(track, solve(setSpeed(track, createRun(track), 2, 3)));
        expect(overshoot.moves - track.par).toBe(2);
        expect(starsForRun(track, overshoot)).toBe(2);
    });

    it('до победы звёзд нет', () => {
        expect(starsForRun(track, solve())).toBe(0);
    });
});

describe('маршруты', () => {
    it('собираются все пять и находятся по id', () => {
        expect(VELOCITY_RUN_LEVELS).toHaveLength(5);
        expect(VELOCITY_RUN_LEVELS.map((l) => l.level_id)).toEqual(['vr-1', 'vr-2', 'vr-3', 'vr-4', 'vr-5']);
        expect(getLevelById('vr-3')?.title).toBe('Разгон по наледи');
        expect(getLevelById('нет такого')).toBeUndefined();
    });

    it.each(VELOCITY_RUN_SPECS.map((s) => [s.level_id, s] as const))(
        '%s: решение единственное по независимому полному перебору',
        (_id, spec) => {
            expect(bruteForceSolutions(spec)).toHaveLength(1);
        },
    );

    it.each(VELOCITY_RUN_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: заявленное решение действительно проходит все ограничения',
        (_id, track) => {
            expect(checkProfile(track, track.solution)).toEqual([]);
            expect(bruteForceSolutions(track)[0]).toEqual(track.solution);
        },
    );

    it.each(VELOCITY_RUN_LEVELS.map((l) => [l.level_id, l] as const))(
        '%s: эталон достижим и три звезды берутся',
        (_id, track) => {
            const run = launch(
                track,
                track.solution.reduce((s, speed, i) => setSpeed(track, s, i, speed), createRun(track)),
            );
            expect(run.status).toBe('done');
            expect(run.moves).toBe(track.par);
            expect(starsForRun(track, run)).toBe(3);
        },
    );

    it('все ограничения ссылаются на существующие участки', () => {
        for (const spec of VELOCITY_RUN_SPECS) {
            const inRange = (at: number) => at >= 1 && at <= spec.segments;
            expect(spec.radars.every((r) => inRange(r.at))).toBe(true);
            expect(spec.checkpoints.every((c) => inRange(c.at))).toBe(true);
            expect(spec.smooth.every(inRange)).toBe(true);
        }
    });

    it('радары и клиенты не дублируются на одном участке', () => {
        for (const spec of VELOCITY_RUN_SPECS) {
            expect(new Set(spec.radars.map((r) => r.at)).size).toBe(spec.radars.length);
            expect(new Set(spec.checkpoints.map((c) => c.at)).size).toBe(spec.checkpoints.length);
        }
    });

    it('сложность не убывает от маршрута к маршруту', () => {
        const weight = (t: (typeof VELOCITY_RUN_LEVELS)[number]) => t.segments * 10 + t.speeds.length;
        const weights = VELOCITY_RUN_LEVELS.map(weight);
        for (let i = 1; i < weights.length; i += 1) {
            expect(weights[i]).toBeGreaterThanOrEqual(weights[i - 1]);
        }
        expect(weights[weights.length - 1]).toBeGreaterThan(weights[0]);
    });

    it('задний ход появляется только с четвёртого маршрута', () => {
        const hasReverse = VELOCITY_RUN_LEVELS.map((t) => t.speeds.some((v) => v < 0));
        expect(hasReverse).toEqual([false, false, false, true, false]);
    });

    it('каждый маршрут требует читать И скорость, И путь', () => {
        for (const track of VELOCITY_RUN_LEVELS) {
            expect(track.radars.length).toBeGreaterThan(0);
            expect(track.checkpoints.length).toBeGreaterThan(0);
        }
    });
});
