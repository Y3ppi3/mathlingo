// src/games/eigenArrow/fate.test.ts
//
// Тесты режима «Приговор». Главная проверка — не «формула совпала с формулой»,
// а «формула совпала с тем, что реально делает стрелка»: тип судьбы отдельно
// определяется прогонкой орбиты на 5000 тиков и сверяется с classifyFate.
import { describe, expect, it } from 'vitest';
import { type Mat2, type Vec2, vecFromAngle } from './vector';
import { analyzeMatrix } from './solver';
import {
    ACCURATE_DEG, SHOWN_TICKS,
    buildFateLevel, classifyFate, judge, lineAngleDeg, lineDiffDeg, lineOrbit,
    lineTurnPerTick, validateFateLevel,
    type FateKind, type FateLevelSpec,
} from './fate';
import { EIGEN_FATE_LEVELS, getFateLevelById } from './fateLevels';

const m = (a: number, b: number, c: number, d: number): Mat2 => [[a, b], [c, d]];

/**
 * Независимый «наблюдатель»: смотрит на орбиту и говорит, что видит.
 * Считает долго — сходимость при кратном корне алгебраическая (~1/n),
 * на десятке тиков её от вращения не отличить.
 */
const empiricalKind = (A: Mat2, start: Vec2): FateKind => {
    const orbit = lineOrbit(A, start, 5000);
    const tail = orbit.slice(-200);
    if (tail.every((x, i) => i === 0 || lineDiffDeg(x, tail[i - 1]) < 0.05)) return 'settles';
    if (tail.every((x, i) => i < 2 || lineDiffDeg(x, tail[i - 2]) < 1e-6)) return 'alternates';
    return 'spins';
};

describe('углы как линии', () => {
    it('v и −v дают один и тот же линейный угол', () => {
        expect(lineAngleDeg([1, 1])).toBeCloseTo(45, 9);
        expect(lineAngleDeg([-1, -1])).toBeCloseTo(45, 9);
    });

    it('линейный угол всегда в [0, 180)', () => {
        for (let deg = -360; deg <= 360; deg += 7) {
            const a = lineAngleDeg(vecFromAngle(deg));
            expect(a).toBeGreaterThanOrEqual(0);
            expect(a).toBeLessThan(180);
        }
    });

    it('расхождение линий не превышает 90° и заворачивается через 0', () => {
        expect(lineDiffDeg(10, 20)).toBeCloseTo(10, 9);
        expect(lineDiffDeg(175, 5)).toBeCloseTo(10, 9);
        expect(lineDiffDeg(0, 90)).toBeCloseTo(90, 9);
        expect(lineDiffDeg(0, 179)).toBeCloseTo(1, 9);
    });
});

describe('поворот за тик', () => {
    it('у матрицы подобия одинаков для любого направления', () => {
        // [[3,−4],[4,3]] = 5·(поворот на atan2(4,3) = 53.13°).
        expect(lineTurnPerTick(m(3, -4, 4, 3))).toBeCloseTo(53.1301, 3);
        expect(lineTurnPerTick(m(2, -1, 1, 2))).toBeCloseTo(26.5651, 3);
    });

    it('поворот против часовой: у зеркальной матрицы угол дополняется до 180°', () => {
        expect(lineTurnPerTick(m(3, 4, -4, 3))).toBeCloseTo(180 - 53.1301, 3);
    });

    it('бросает на комплексной матрице, которая не является подобием', () => {
        // tr = 0, det = 2 → комплексные λ, но эллиптическое вращение:
        // за тик разные направления поворачиваются по-разному.
        expect(() => lineTurnPerTick(m(0, -2, 1, 0))).toThrow(/не постоянен/);
    });
});

describe('приговор матрице', () => {
    it('|λ₁| > |λ₂| — приходит к одной линии (главному собственному вектору)', () => {
        const fate = classifyFate(m(2, 0, 0, 1), [1, 1]);
        expect(fate.kind).toBe('settles');
        expect(fate.refineDeg).toBeCloseTo(0, 6); // ось x
    });

    it('λ и −λ — две линии по очереди, вторая зависит от старта', () => {
        const A = m(0, 1, 2, 0);
        expect(classifyFate(A, [1, 1]).kind).toBe('alternates');
        // A·[1,1] = [1,2] → 63.43°
        expect(classifyFate(A, [1, 1]).refineDeg).toBeCloseTo(63.4349, 3);
        // A·[1,0] = [0,2] → 90°
        expect(classifyFate(A, [1, 0]).refineDeg).toBeCloseTo(90, 6);
    });

    it('комплексные λ — вечное вращение', () => {
        const fate = classifyFate(m(3, -4, 4, 3), [1, 0]);
        expect(fate.kind).toBe('spins');
        expect(fate.refineDeg).toBeCloseTo(53.1301, 3);
    });

    it('кратный корень с одним собственным вектором — приходит, но медленно', () => {
        const fate = classifyFate(m(2, 1, 0, 2), [1, 1]);
        expect(fate.kind).toBe('settles');
        expect(fate.refineDeg).toBeCloseTo(0, 6);
        expect(fate.why).toMatch(/ползёт/);
    });

    it('A = λ·I — приговор «одна линия», но линия там, где старт', () => {
        const A = m(3, 0, 0, 3);
        expect(classifyFate(A, [2, 1]).refineDeg).toBeCloseTo(26.5651, 3);
        expect(classifyFate(A, [0, 1]).refineDeg).toBeCloseTo(90, 6);
        expect(classifyFate(A, [1, 0]).kind).toBe('settles');
    });

    it('собственные значения расписаны для разбора', () => {
        expect(classifyFate(m(3, -4, 4, 3), [1, 0]).lambda).toMatch(/i$/);
        expect(classifyFate(m(0, 1, 2, 0), [1, 1]).lambda).toMatch(/равны по модулю/);
        expect(classifyFate(m(2, 1, 0, 2), [1, 1]).lambda).toMatch(/λ₁ = λ₂/);
    });

    it('минус в разборе типографский, а не дефис', () => {
        const fate = classifyFate(m(0, 1, 2, 0), [1, 1]);
        expect(fate.lambda).toContain('−');
        expect(fate.lambda).not.toContain('-');
    });
});

describe('приговор совпадает с тем, что видно на орбите', () => {
    const cases: Array<{ A: Mat2; start: Vec2; note: string }> = [
        { A: m(2, 0, 0, 1), start: [1, 1], note: 'явная доминанта' },
        { A: m(2, 3, 0, 4), start: [0, 1], note: 'косая доминанта' },
        { A: m(0, 1, 2, 1), start: [1, 0], note: 'отрицательное второе λ' },
        { A: m(10, 1, 1, 10), start: [1, 0], note: 'медленная сходимость' },
        { A: m(2, 1, 0, 2), start: [1, 1], note: 'жорданова клетка' },
        { A: m(3, 0, 0, 3), start: [2, 1], note: 'скалярная' },
        { A: m(0, 1, 2, 0), start: [1, 1], note: 'λ и −λ' },
        { A: m(1, 2, 3, -1), start: [1, 0], note: 'λ и −λ, неочевидно' },
        { A: m(3, -4, 4, 3), start: [1, 0], note: 'поворот 53°' },
        { A: m(2, -1, 1, 2), start: [1, 0], note: 'поворот 27°' },
    ];

    for (const { A, start, note } of cases) {
        it(`${note}`, () => {
            expect(classifyFate(A, start).kind).toBe(empiricalKind(A, start));
        });
    }

    it('со случайных стартов приговор не меняется (кроме собственных направлений)', () => {
        const A = m(3, -4, 4, 3);
        for (let deg = 0; deg < 180; deg += 11) {
            expect(classifyFate(A, vecFromAngle(deg)).kind).toBe('spins');
        }
    });
});

describe('судейство', () => {
    const fate = classifyFate(m(3, -4, 4, 3), [1, 0]); // spins, 53.13°

    it('неверный тип судьбы — 0★, уточнение не засчитывается', () => {
        const j = judge(fate, { kind: 'settles', refineDeg: 53 });
        expect(j.verdictCorrect).toBe(false);
        expect(j.stars).toBe(0);
        expect(j.refineErrorDeg).toBe(90);
    });

    it('верный тип и точное уточнение — 3★', () => {
        expect(judge(fate, { kind: 'spins', refineDeg: 53 }).stars).toBe(3);
    });

    it('верный тип, уточнение рядом — 2★', () => {
        const j = judge(fate, { kind: 'spins', refineDeg: 63 });
        expect(j.stars).toBe(2);
        expect(j.refineErrorDeg).toBeCloseTo(9.87, 1);
    });

    it('верный тип, уточнение мимо — 1★', () => {
        expect(judge(fate, { kind: 'spins', refineDeg: 10 }).stars).toBe(1);
    });

    it('порог 3★ ровно на границе точности', () => {
        const exact = fate.refineDeg;
        expect(judge(fate, { kind: 'spins', refineDeg: exact + ACCURATE_DEG - 0.01 }).stars).toBe(3);
        expect(judge(fate, { kind: 'spins', refineDeg: exact + ACCURATE_DEG + 0.01 }).stars).toBe(2);
    });

    it('угадал величину поворота, но не сторону — отмечаем отдельно', () => {
        const j = judge(fate, { kind: 'spins', refineDeg: 180 - fate.refineDeg });
        expect(j.mirrored).toBe(true);
        expect(j.stars).toBe(1);
    });

    it('точный ответ зеркальным не считается', () => {
        expect(judge(fate, { kind: 'spins', refineDeg: fate.refineDeg }).mirrored).toBe(false);
    });

    it('для «одной линии» зеркальности нет — там угол, а не поворот', () => {
        const settles = classifyFate(m(2, 0, 0, 1), [1, 1]); // линия 0°
        const j = judge(settles, { kind: 'settles', refineDeg: 180 - 0 - 90 });
        expect(j.mirrored).toBe(false);
    });
});

describe('проверка уровня симуляцией', () => {
    const spec = (over: Partial<FateLevelSpec>): FateLevelSpec => ({
        level_id: 'test', title: 'Тест', tier: 3, story: '',
        matrix: [[0, 1], [2, 0]], start: [1, 1], ...over,
    });

    it('честный уровень проходит', () => {
        expect(validateFateLevel(spec({})).valid).toBe(true);
    });

    it('отклоняет поворот ровно на 90°: по линиям это две линии, а не вращение', () => {
        const v = validateFateLevel(spec({ matrix: [[0, -1], [1, 0]], start: [1, 0] }));
        expect(v.valid).toBe(false);
        expect(v.reason).toMatch(/фиксированных линий/);
    });

    it('отклоняет поворот на 60° и на 45° по той же причине', () => {
        const c60 = Math.cos(Math.PI / 3);
        const s60 = Math.sin(Math.PI / 3);
        expect(validateFateLevel(spec({ matrix: [[c60, -s60], [s60, c60]], start: [1, 0] })).valid).toBe(false);
        expect(validateFateLevel(spec({ matrix: [[1, -1], [1, 1]], start: [1, 0] })).valid).toBe(false);
    });

    it('отклоняет «две по очереди», если старт лежит на собственном векторе', () => {
        // Собственные векторы [[0,1],[2,0]] — это [1, ±√2].
        const v = validateFateLevel(spec({ start: [1, Math.SQRT2] }));
        expect(v.valid).toBe(false);
        expect(v.reason).toMatch(/собственному вектору/);
    });

    it('отклоняет комплексную матрицу, у которой поворот за тик непостоянен', () => {
        const v = validateFateLevel(spec({ matrix: [[0, -2], [1, 0]], start: [1, 0] }));
        expect(v.valid).toBe(false);
        expect(v.reason).toMatch(/не постоянен/);
    });

    it('отклоняет матрицу не 2×2, нулевой и некорректный старт', () => {
        expect(validateFateLevel(spec({ matrix: [[1, 2, 3], [4, 5, 6]] })).valid).toBe(false);
        expect(validateFateLevel(spec({ start: [0, 0] })).valid).toBe(false);
        expect(validateFateLevel(spec({ start: [1] })).valid).toBe(false);
    });

    it('buildFateLevel падает громко, а не отдаёт кривой уровень', () => {
        expect(() => buildFateLevel(spec({ level_id: 'плохой', start: [0, 0] })))
            .toThrow(/плохой/);
    });
});

describe('орбита', () => {
    it('lineOrbit отдаёт ticks+1 углов, начиная со старта', () => {
        const orbit = lineOrbit(m(0, 1, 2, 0), [1, 1], SHOWN_TICKS);
        expect(orbit).toHaveLength(SHOWN_TICKS + 1);
        expect(orbit[0]).toBeCloseTo(45, 9);
    });

    it('у «двух по очереди» орбита возвращается через тик на второй', () => {
        const orbit = lineOrbit(m(0, 1, 2, 0), [1, 1], 6);
        expect(lineDiffDeg(orbit[0], orbit[2])).toBeLessThan(1e-9);
        expect(lineDiffDeg(orbit[1], orbit[3])).toBeLessThan(1e-9);
        expect(lineDiffDeg(orbit[0], orbit[1])).toBeGreaterThan(5);
    });

    it('жорданова клетка за показанные тики до судьбы НЕ доходит — в этом и урок', () => {
        const orbit = lineOrbit(m(2, 1, 0, 2), [1, 1], SHOWN_TICKS);
        expect(lineDiffDeg(orbit[SHOWN_TICKS], 0)).toBeGreaterThan(3);
        // но движется в её сторону
        expect(lineDiffDeg(orbit[SHOWN_TICKS], 0)).toBeLessThan(lineDiffDeg(orbit[0], 0));
    });

    it('у скалярной матрицы стрелка не двигается вовсе', () => {
        const orbit = lineOrbit(m(3, 0, 0, 3), [2, 1], SHOWN_TICKS);
        expect(new Set(orbit.map((a) => a.toFixed(6))).size).toBe(1);
    });
});

describe('набор уровней', () => {
    it('все уровни собираются', () => {
        expect(EIGEN_FATE_LEVELS.length).toBeGreaterThanOrEqual(6);
    });

    it('идентификаторы уникальны и не пересекаются с базовым режимом', () => {
        const ids = EIGEN_FATE_LEVELS.map((l) => l.level_id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.every((id) => id.startsWith('ef-'))).toBe(true);
    });

    it('представлены все три судьбы', () => {
        const kinds = new Set(EIGEN_FATE_LEVELS.map((l) => l.fate.kind));
        expect(kinds).toEqual(new Set(['settles', 'alternates', 'spins']));
    });

    it('приговор каждого уровня подтверждается прогонкой орбиты', () => {
        for (const level of EIGEN_FATE_LEVELS) {
            const A = level.matrix as unknown as Mat2;
            const start = level.start as unknown as Vec2;
            expect(empiricalKind(A, start)).toBe(level.fate.kind);
        }
    });

    it('уточнение каждого уровня — угол в [0, 180)', () => {
        for (const level of EIGEN_FATE_LEVELS) {
            expect(level.fate.refineDeg).toBeGreaterThanOrEqual(0);
            expect(level.fate.refineDeg).toBeLessThan(180);
        }
    });

    it('ни один уровень не годится для базового режима — иначе он был бы там', () => {
        for (const level of EIGEN_FATE_LEVELS) {
            expect(analyzeMatrix(level.matrix as unknown as Mat2)).toBeNull();
        }
    });

    it('ответы не сводятся к одному числу — угадать серией не выйдет', () => {
        const answers = EIGEN_FATE_LEVELS.map((l) => Math.round(l.fate.refineDeg));
        expect(new Set(answers).size).toBeGreaterThanOrEqual(5);
    });

    it('поиск по id работает и не находит несуществующего', () => {
        expect(getFateLevelById('ef-1')?.title).toBe('Через одну');
        expect(getFateLevelById('ea-1')).toBeUndefined();
    });
});
