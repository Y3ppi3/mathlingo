// src/games/windThrow/windThrow.test.ts
//
// Тесты «Метания по ветру». Главное здесь — ЗНАК: снос складывается из
// участков, которые гасят друг друга, и «ровно ноль» проверяется точно, потому
// что вся арифметика целая (удвоенные единицы).
import { describe, expect, it } from 'vitest';
import {
    allShots, buildWind, drift2, formatDrift, missOf, starsForMiss,
    type WindSpec,
} from './wind';
import {
    createRun, currentDrift2, latestLaunch, missForRun, setLaunch, setStrength,
    shotOf, starsForRun, throwIt, windowOf,
} from './engine';
import { WIND_LEVELS, getWindById } from './levels';

const spec = (over: Partial<WindSpec> = {}): WindSpec => ({
    level_id: 'test', title: 'Тест', tier: 1, story: '',
    wind: [0, 2, 3, 2, 0, 0, 0, 0],
    strengths: [{ label: 'слабо', duration: 2 }, { label: 'средне', duration: 4 }],
    targetDrift: 0,
    ...over,
});

/** Независимый счёт сноса: по одной трапеции за минуту. */
const bruteDrift2 = (wind: number[], from: number, to: number): number => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += wind[i] + wind[i + 1];
    return sum;
};

describe('снос', () => {
    const wind = [0, 3, 0, -3, 0];

    it('считается суммой трапеций в удвоенных единицах', () => {
        expect(drift2(wind, 0, 1)).toBe(3);  // (0+3)
        expect(drift2(wind, 0, 2)).toBe(6);  // (0+3) + (3+0)
    });

    it('участки разного знака гасят друг друга', () => {
        // Правый горб [0,2] даёт +6, левая яма [2,4] даёт −6.
        expect(drift2(wind, 0, 2)).toBe(6);
        expect(drift2(wind, 2, 4)).toBe(-6);
        expect(drift2(wind, 0, 4)).toBe(0);
    });

    it('пустое окно даёт ноль', () => {
        expect(drift2(wind, 2, 2)).toBe(0);
    });

    it('всегда целый — половинки появляются только при печати', () => {
        for (let a = 0; a < wind.length; a++) {
            for (let b = a; b < wind.length; b++) {
                expect(Number.isInteger(drift2(wind, a, b))).toBe(true);
            }
        }
    });

    it('окно за пределами прогноза — ошибка, а не тихий ноль', () => {
        expect(() => drift2(wind, 0, 9)).toThrow(/за пределы/);
        expect(() => drift2(wind, 3, 1)).toThrow(/раньше/);
    });

    it('совпадает с независимым счётом', () => {
        for (let a = 0; a < wind.length; a++) {
            for (let b = a; b < wind.length; b++) {
                expect(drift2(wind, a, b)).toBe(bruteDrift2(wind, a, b));
            }
        }
    });
});

describe('печать', () => {
    it('знак типографский, ноль без знака', () => {
        expect(formatDrift(0)).toBe('0');
        expect(formatDrift(4)).toBe('+2');
        expect(formatDrift(-4)).toBe('−2');
        expect(formatDrift(-4)).not.toContain('-');
    });

    it('половинки через запятую', () => {
        expect(formatDrift(5)).toBe('+2,5');
        expect(formatDrift(-5)).toBe('−2,5');
    });
});

describe('звёзды по промаху', () => {
    it('точно в цель — три', () => {
        expect(starsForMiss(0)).toBe(3);
    });

    it('промах до единицы — две', () => {
        expect(starsForMiss(1)).toBe(2);
        expect(starsForMiss(2)).toBe(2);
    });

    it('промах побольше — одна', () => {
        expect(starsForMiss(3)).toBe(1);
        expect(starsForMiss(6)).toBe(1);
    });

    it('мимо мишени — ноль', () => {
        expect(starsForMiss(7)).toBe(0);
    });
});

describe('сборка уровня', () => {
    it('честный уровень собирается и знает точные попадания', () => {
        const level = buildWind(spec());
        expect(level.minutes).toBe(7);
        expect(level.exact.length).toBeGreaterThan(0);
        for (const s of level.exact) expect(s.drift2).toBe(level.target2);
    });

    it('отклоняет недостижимую цель', () => {
        expect(() => buildWind(spec({ targetDrift: 99 }))).toThrow(/недостижима/);
    });

    it('отклоняет дробный ветер', () => {
        expect(() => buildWind(spec({ wind: [0, 1.5, 3, 2, 0, 0, 0, 0] }))).toThrow(/целой/);
    });

    it('отклоняет цель не кратную половине', () => {
        expect(() => buildWind(spec({ targetDrift: 0.3 }))).toThrow(/кратна половине/);
    });

    it('отклоняет полёт длиннее прогноза', () => {
        expect(() => buildWind(spec({
            strengths: [{ label: 'слабо', duration: 2 }, { label: 'вечно', duration: 99 }],
        }))).toThrow(/длиннее всего прогноза/);
    });

    it('отклоняет две силы с одинаковой длительностью', () => {
        expect(() => buildWind(spec({
            strengths: [{ label: 'а', duration: 2 }, { label: 'б', duration: 2 }],
        }))).toThrow(/одинаковая длительность/);
    });

    it('отклоняет слишком короткий прогноз и неверное число сил', () => {
        expect(() => buildWind(spec({ wind: [0, 1, 2] }))).toThrow(/от 4 до 15 минут/);
        expect(() => buildWind(spec({ strengths: [{ label: 'одна', duration: 2 }] })))
            .toThrow(/от 2 до 4/);
    });

    it('со второго тира отклоняет ответ «сразу и посильнее»', () => {
        // Ветер только в начале: самый длинный бросок с нуля соберёт всё.
        expect(() => buildWind(spec({
            tier: 2, wind: [0, 2, 3, 2, 0, 0, 0, 0], targetDrift: 7,
        }))).toThrow(/нулевой минуты самой большой силой|слишком легко|промахнуться/);
    });

    it('с третьего тира требует ровно одно точное попадание', () => {
        expect(() => buildWind(spec({ tier: 3 }))).toThrow(/нужно ровно одно/);
    });
});

describe('бросок', () => {
    const level = buildWind(spec());

    it('свежий заход — слабый бросок с нулевой минуты', () => {
        const run = createRun();
        expect(run.strength).toBe(0);
        expect(run.launch).toBe(0);
        expect(windowOf(level, run)).toEqual({ from: 0, to: 2 });
    });

    it('момент броска ограничен концом прогноза', () => {
        const run = setLaunch(level, createRun(), 99);
        expect(run.launch).toBe(latestLaunch(level, 0));
        expect(run.launch + level.strengths[0].duration).toBe(level.minutes);
    });

    it('смена силы подтягивает момент, если полёт перестал помещаться', () => {
        let run = setLaunch(level, createRun(), latestLaunch(level, 0));
        run = setStrength(level, run, 1); // более длинный полёт
        expect(run.launch).toBe(latestLaunch(level, 1));
        expect(run.launch + level.strengths[1].duration).toBeLessThanOrEqual(level.minutes);
    });

    it('несуществующая сила игнорируется', () => {
        expect(setStrength(level, createRun(), 9).strength).toBe(0);
    });

    it('снос считается по текущему окну', () => {
        const run = setLaunch(level, createRun(), 1);
        expect(currentDrift2(level, run)).toBe(drift2(level.wind, 1, 3));
    });

    it('после броска ничего не меняется', () => {
        const run = throwIt(createRun());
        expect(setLaunch(level, run, 3)).toEqual(run);
        expect(setStrength(level, run, 1)).toEqual(run);
    });

    it('shotOf описывает ровно текущий выбор', () => {
        const run = setLaunch(level, setStrength(level, createRun(), 1), 2);
        expect(shotOf(level, run)).toEqual({ strength: 1, launch: 2, drift2: drift2(level.wind, 2, 6) });
    });
});

describe('звёзды за бросок', () => {
    const level = buildWind(spec());
    const throwAt = (strength: number, launch: number) =>
        throwIt(setLaunch(level, setStrength(level, createRun(), strength), launch));

    it('точное попадание — три звезды', () => {
        const best = level.exact[0];
        const run = throwAt(best.strength, best.launch);
        expect(missForRun(level, run)).toBe(0);
        expect(starsForRun(level, run)).toBe(3);
    });

    it('крупный промах — ноль', () => {
        // Окно на самом ветреном участке при цели «ноль».
        const run = throwAt(0, 1);
        expect(missForRun(level, run)).toBeGreaterThan(6);
        expect(starsForRun(level, run)).toBe(0);
    });

    it('пока не бросил, звёзд нет', () => {
        const best = level.exact[0];
        const run = setLaunch(level, setStrength(level, createRun(), best.strength), best.launch);
        expect(starsForRun(level, run)).toBe(0);
    });
});

describe('набор уровней', () => {
    it('все шесть собираются', () => {
        expect(WIND_LEVELS).toHaveLength(6);
        expect(new Set(WIND_LEVELS.map((l) => l.level_id)).size).toBe(6);
    });

    it('тиры не убывают по ходу списка', () => {
        const tiers = WIND_LEVELS.map((l) => l.tier);
        expect([...tiers].sort((a, b) => a - b)).toEqual(tiers);
    });

    it('на каждом уровне есть точное попадание, и оно действительно точное', () => {
        for (const level of WIND_LEVELS) {
            expect(level.exact.length).toBeGreaterThan(0);
            for (const s of level.exact) {
                expect(drift2(level.wind, s.launch, s.launch + level.strengths[s.strength].duration))
                    .toBe(level.target2);
                expect(missOf(level, s)).toBe(0);
            }
        }
    });

    it('перечень бросков совпадает с независимым перебором', () => {
        for (const level of WIND_LEVELS) {
            const mine = allShots(level);
            let count = 0;
            level.strengths.forEach((s) => {
                for (let l = 0; l + s.duration <= level.minutes; l++) count += 1;
            });
            expect(mine).toHaveLength(count);
        }
    });

    it('с третьего тира верный бросок единственный', () => {
        for (const level of WIND_LEVELS.filter((l) => l.tier >= 3)) {
            expect(level.exact).toHaveLength(1);
        }
    });

    it('со второго тира наугад не попасть: точных мало и промахнуться есть чем', () => {
        for (const level of WIND_LEVELS.filter((l) => l.tier >= 2)) {
            expect(level.exact.length).toBeLessThanOrEqual(Math.max(2, Math.floor(level.shots.length / 4)));
            expect(level.shots.some((s) => Math.abs(s.drift2 - level.target2) > 6)).toBe(true);
        }
    });

    it('есть уровни и с нулевой целью, и с ненулевой', () => {
        const targets = new Set(WIND_LEVELS.map((l) => l.target2 === 0));
        expect(targets).toEqual(new Set([true, false]));
    });

    it('ветер где-то меняет знак — иначе гасить нечему', () => {
        const changing = WIND_LEVELS.filter(
            (l) => l.wind.some((w) => w > 0) && l.wind.some((w) => w < 0),
        );
        expect(changing.length).toBeGreaterThanOrEqual(5);
    });

    it('поиск по id работает и не находит чужого', () => {
        expect(getWindById('wt-1')?.title).toBe('Затишье');
        expect(getWindById('bl-1')).toBeUndefined();
    });
});
