// src/games/brakeLine/brakeLine.test.ts
//
// Тесты «Тормози по касательной». Главное здесь — что «идеальная тормозная
// кривая» ВЫВЕДЕНА, а не подобрана: оптимальный план сверяется с полным
// перебором по состояниям (участок, скорость). Ровно этого роадмап и не смог
// сделать, признав в §6 Q5, что кривую придётся калибровать руками.
import { describe, expect, it } from 'vitest';
import {
    allowedSpeeds, buildTrack, curvatureAt, limitAt, optimalPlan, planProblems, scoreOf,
    type Track, type TrackSpec,
} from './track';
import {
    actualSpeeds, createRun, isClean, nudge, problemsOf, race, scoreForRun, setSpeed,
    starsForRun,
} from './engine';
import { BRAKE_TRACKS, getTrackById } from './levels';

const spec = (over: Partial<TrackSpec> = {}): TrackSpec => ({
    level_id: 'test', title: 'Тест', tier: 1, story: '',
    profile: [0, 0, 0, 0, 3, 0, 0, 0, 0],
    maxSpeed: 9, curvaturePenalty: 1, startSpeed: 3, accelUp: 1, brakeDown: 2,
    ...over,
});

/**
 * Независимый перебор: максимум суммы скоростей по всем допустимым планам.
 * Динамика по состоянию (участок, скорость) — без обратного прохода.
 */
const bruteForceBest = (track: Track): number => {
    const cap = Math.max(...track.limits);
    let layer = new Map<number, number>([[track.startSpeed, 0]]);
    for (let i = 0; i < track.segments; i++) {
        const next = new Map<number, number>();
        for (const [prev, sum] of layer) {
            const lo = Math.max(1, prev - track.brakeDown);
            const hi = Math.min(track.limits[i], prev + track.accelUp, cap);
            for (let v = lo; v <= hi; v++) {
                const total = sum + v;
                if ((next.get(v) ?? -Infinity) < total) next.set(v, total);
            }
        }
        layer = next;
    }
    return Math.max(...layer.values());
};

describe('кривизна и пределы', () => {
    it('на прямой кривизна нулевая, предел максимальный', () => {
        const s = spec({ profile: [0, 0, 0, 0, 0, 0, 0, 0] });
        expect(curvatureAt(s.profile, 0)).toBe(0);
        expect(limitAt(s, 0)).toBe(9);
    });

    it('на изломе кривизна больше нуля, предел ниже', () => {
        const s = spec();
        // Излом профиля вокруг узла 4 — самая тесная точка трассы.
        expect(curvatureAt(s.profile, 3)).toBeGreaterThan(0);
        expect(limitAt(s, 3)).toBeLessThan(9);
    });

    it('у крайних участков соседа нет — считаем прямой', () => {
        const s = spec();
        expect(curvatureAt(s.profile, s.profile.length - 2)).toBe(0);
    });

    it('предел никогда не опускается ниже единицы', () => {
        const s = spec({ profile: [0, 0, 50, 0, 0, 0, 0, 0], curvaturePenalty: 5 });
        for (let i = 0; i < s.profile.length - 1; i++) expect(limitAt(s, i)).toBeGreaterThanOrEqual(1);
    });
});

describe('обратный проход', () => {
    it('опускает потолок там, где к повороту не успеть сбросить', () => {
        // Предел 9, потом 3: с тормозом −2 на предыдущем участке нельзя ехать
        // быстрее 5, иначе к повороту не сбросишь.
        expect(allowedSpeeds([9, 9, 3, 9], 2)).toEqual([7, 5, 3, 9]);
    });

    it('на последнем участке потолок равен пределу', () => {
        const a = allowedSpeeds([9, 4, 7], 2);
        expect(a[2]).toBe(7);
    });

    it('при сильном тормозе заранее тормозить не нужно', () => {
        expect(allowedSpeeds([9, 9, 3, 9], 9)).toEqual([9, 9, 3, 9]);
    });
});

describe('оптимальный план', () => {
    it('совпадает с полным перебором по состояниям', () => {
        const track = buildTrack(spec());
        expect(track.par).toBe(bruteForceBest(track));
    });

    it('сам по себе не нарушает правил', () => {
        const track = buildTrack(spec());
        expect(planProblems(track, track.optimal)).toEqual([]);
    });

    it('разгоняется не быстрее accelUp', () => {
        const track = buildTrack(spec());
        let prev = track.startSpeed;
        for (const v of track.optimal) {
            expect(v - prev).toBeLessThanOrEqual(track.accelUp);
            prev = v;
        }
    });

    it('чем сильнее тормоз, тем выше пар', () => {
        const weak = buildTrack(spec({ brakeDown: 1 }));
        const strong = buildTrack(spec({ brakeDown: 4 }));
        expect(strong.par).toBeGreaterThan(weak.par);
    });

    it('optimalPlan детерминирован', () => {
        const s = spec();
        const limits = Array.from({ length: s.profile.length - 1 }, (_, i) => limitAt(s, i));
        expect(optimalPlan(s, limits)).toEqual(optimalPlan(s, limits));
    });
});

describe('проверка плана', () => {
    const track = buildTrack(spec());

    it('ловит превышение предела', () => {
        const plan = [...track.optimal];
        plan[3] = track.limits[3] + 2;
        expect(planProblems(track, plan).some((p) => p.kind === 'limit')).toBe(true);
    });

    it('ловит слишком резкий разгон', () => {
        const plan = [...track.optimal];
        plan[0] = track.startSpeed + track.accelUp + 1;
        expect(planProblems(track, plan)[0].kind).toBe('accel');
    });

    it('ловит слишком резкое торможение', () => {
        const plan = new Array(track.segments).fill(track.startSpeed);
        plan[1] = 1;
        plan[0] = track.startSpeed + track.brakeDown + 1 > track.limits[0]
            ? track.limits[0] : track.startSpeed + track.brakeDown + 1;
        const problems = planProblems(track, plan);
        expect(problems.some((p) => p.kind === 'brake' || p.kind === 'accel')).toBe(true);
    });

    it('ловит остановку', () => {
        const plan = [...track.optimal];
        plan[2] = 0;
        expect(planProblems(track, plan).some((p) => p.kind === 'stopped')).toBe(true);
    });
});

describe('сборка трассы', () => {
    it('честная трасса собирается', () => {
        const track = buildTrack(spec());
        expect(track.segments).toBe(8);
        expect(track.par).toBeGreaterThan(0);
    });

    it('отклоняет слишком короткий и слишком длинный профиль', () => {
        expect(() => buildTrack(spec({ profile: [0, 0, 0] }))).toThrow(/от 7 до 17/);
        expect(() => buildTrack(spec({ profile: new Array(18).fill(0) }))).toThrow(/от 7 до 17/);
    });

    it('отклоняет дробные пределы: их пришлось бы округлять на глаз', () => {
        expect(() => buildTrack(spec({ curvaturePenalty: 0.5 }))).toThrow(/должны быть целыми/);
    });

    it('отклоняет неположительные параметры машины', () => {
        expect(() => buildTrack(spec({ accelUp: 0 }))).toThrow(/положительными/);
        expect(() => buildTrack(spec({ startSpeed: 0 }))).toThrow(/положительными/);
    });

    it('со второго тира требует, чтобы где-то надо было тормозить заранее', () => {
        // Тормоз сильнее любого перепада — «еду по знакам» и так работает.
        expect(() => buildTrack(spec({ tier: 2, brakeDown: 9 })))
            .toThrow(/тормозить заранее/);
    });
});

describe('заезд', () => {
    const track = buildTrack(spec());

    it('свежий план — минимальная скорость везде', () => {
        const run = createRun(track);
        expect(run.plan).toEqual(new Array(track.segments).fill(1));
        expect(scoreForRun(run)).toBe(track.segments);
    });

    it('скорость ограничена пределом участка и единицей снизу', () => {
        let run = setSpeed(track, createRun(track), 3, 99);
        expect(run.plan[3]).toBe(track.limits[3]);
        run = setSpeed(track, run, 3, -5);
        expect(run.plan[3]).toBe(1);
    });

    it('nudge двигает на шаг', () => {
        const run = nudge(track, createRun(track), 0, 2);
        expect(run.plan[0]).toBe(3);
    });

    it('несуществующий участок игнорируется', () => {
        const run = setSpeed(track, createRun(track), 99, 5);
        expect(run.plan).toEqual(new Array(track.segments).fill(1));
    });

    it('после заезда план не меняется', () => {
        const run = race(createRun(track));
        expect(setSpeed(track, run, 0, 5)).toEqual(run);
    });

    it('нарушения разгона и торможения остаются видимыми — в них и задача', () => {
        const run = setSpeed(track, createRun(track), 0, track.limits[0]);
        expect(problemsOf(track, run).some((p) => p.kind === 'accel')).toBe(true);
    });

    it('actualSpeeds показывает, что машина реально смогла бы', () => {
        const run = setSpeed(track, createRun(track), 0, track.limits[0]);
        const actual = actualSpeeds(track, run);
        expect(actual[0]).toBe(track.startSpeed + track.accelUp);
    });
});

describe('звёзды', () => {
    const track = buildTrack(spec());
    const raceWith = (plan: number[]) => {
        let run = createRun(track);
        plan.forEach((v, i) => { run = setSpeed(track, run, i, v); });
        return race(run);
    };

    it('оптимальный план — три звезды', () => {
        const run = raceWith(track.optimal);
        expect(isClean(track, run)).toBe(true);
        expect(starsForRun(track, run)).toBe(3);
    });

    it('на балл-другой медленнее — две', () => {
        const plan = [...track.optimal];
        plan[plan.length - 1] -= 2;
        const run = raceWith(plan);
        expect(isClean(track, run)).toBe(true);
        expect(starsForRun(track, run)).toBe(2);
    });

    it('заметно медленнее — одна', () => {
        expect(starsForRun(track, raceWith(new Array(track.segments).fill(1)))).toBe(1);
    });

    it('вылет с трассы — ноль, каким бы быстрым заезд ни был', () => {
        const plan = [...track.optimal];
        plan[0] = track.startSpeed + track.accelUp + 3;
        const run = raceWith(plan);
        expect(scoreForRun(run)).toBeGreaterThan(track.par - 5);
        expect(starsForRun(track, run)).toBe(0);
    });

    it('пока не поехал, звёзд нет', () => {
        let run = createRun(track);
        track.optimal.forEach((v, i) => { run = setSpeed(track, run, i, v); });
        expect(starsForRun(track, run)).toBe(0);
    });
});

describe('набор трасс', () => {
    it('все шесть собираются', () => {
        expect(BRAKE_TRACKS).toHaveLength(6);
        expect(new Set(BRAKE_TRACKS.map((t) => t.level_id)).size).toBe(6);
    });

    it('тиры не убывают по ходу списка', () => {
        const tiers = BRAKE_TRACKS.map((t) => t.tier);
        expect([...tiers].sort((a, b) => a - b)).toEqual(tiers);
    });

    it('пар каждой трассы подтверждается полным перебором', () => {
        for (const track of BRAKE_TRACKS) {
            expect(track.par).toBe(bruteForceBest(track));
        }
    });

    it('со второго тира где-то приходится тормозить заранее', () => {
        for (const track of BRAKE_TRACKS.filter((t) => t.tier >= 2)) {
            expect(track.allowed.some((a, i) => a < track.limits[i])).toBe(true);
        }
    });

    it('со второго тира «еду по пределам» строго хуже оптимума', () => {
        for (const track of BRAKE_TRACKS.filter((t) => t.tier >= 2)) {
            expect(track.par).toBeLessThan(scoreOf(track.limits));
        }
    });

    it('пределы целые и не ниже единицы', () => {
        for (const track of BRAKE_TRACKS) {
            for (const l of track.limits) {
                expect(Number.isInteger(l)).toBe(true);
                expect(l).toBeGreaterThanOrEqual(1);
            }
        }
    });

    it('поиск по id работает и не находит чужого', () => {
        expect(getTrackById('bl-1')?.title).toBe('Одна шпилька');
        expect(getTrackById('lr-1')).toBeUndefined();
    });
});
