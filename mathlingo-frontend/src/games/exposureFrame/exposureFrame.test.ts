// src/games/exposureFrame/exposureFrame.test.ts
//
// Тесты «Выдержки». Пар в каждом уровне сверяется с независимым перебором,
// написанным здесь заново: если движок и уровни разойдутся, звёзды начнут
// врать, а заметить это по экрану нельзя.
import { describe, expect, it } from 'vitest';
import {
    buildFrame, exposure2, exposureOf, formatUnits, inBand,
    windowLength, windowsInBand,
    type Frame, type FrameSpec,
} from './frame';
import {
    createRun, currentExposure2, isInBand, moveClose, moveOpen, shoot, starsForRun, windowOf,
} from './engine';
import { EXPOSURE_LEVELS, getFrameById } from './levels';

const spec = (over: Partial<FrameSpec> = {}): FrameSpec => ({
    level_id: 'test', title: 'Тест', tier: 1, story: '',
    brightness: [2, 3, 4, 5, 6, 5, 4, 3, 2], targetLo: 8, targetHi: 11, ...over,
});

/** Независимый перебор: минимальная длина окна, попадающего в диапазон. */
const bruteForcePar = (frame: Frame): number => {
    let best = Infinity;
    for (let open = 0; open <= frame.minutes; open++) {
        let sum2 = 0;
        for (let close = open + 1; close <= frame.minutes; close++) {
            sum2 += frame.brightness[close - 1] + frame.brightness[close];
            if (sum2 >= frame.lo2 && sum2 <= frame.hi2) best = Math.min(best, close - open);
        }
    }
    return best;
};

describe('площадь окна', () => {
    const b = [2, 3, 4, 5];

    it('пустое окно даёт ноль', () => {
        expect(exposure2(b, 2, 2)).toBe(0);
        expect(exposureOf(b, 0, 0)).toBe(0);
    });

    it('одна минута — трапеция, а не прямоугольник', () => {
        // (2+3)/2 = 2,5 — среднее, а не значение в левом узле.
        expect(exposureOf(b, 0, 1)).toBe(2.5);
    });

    it('складывается по кускам', () => {
        expect(exposure2(b, 0, 3)).toBe(exposure2(b, 0, 1) + exposure2(b, 1, 2) + exposure2(b, 2, 3));
    });

    it('удвоенные единицы всегда целые', () => {
        for (let o = 0; o <= 3; o++) {
            for (let c = o; c <= 3; c++) expect(Number.isInteger(exposure2(b, o, c))).toBe(true);
        }
    });

    it('окно за пределами кадра — ошибка, а не тихий ноль', () => {
        expect(() => exposure2(b, 0, 9)).toThrow(/за пределы/);
        expect(() => exposure2(b, -1, 2)).toThrow(/за пределы/);
        expect(() => exposure2(b, 2, 1)).toThrow(/раньше/);
    });

    it('печатается с половинками через запятую', () => {
        expect(formatUnits(42)).toBe('21');
        expect(formatUnits(43)).toBe('21,5');
        expect(formatUnits(0)).toBe('0');
    });
});

describe('сборка уровня', () => {
    it('честный уровень собирается и знает свой пар', () => {
        const frame = buildFrame(spec());
        expect(frame.minutes).toBe(8);
        expect(frame.par).toBe(bruteForcePar(frame));
        expect(frame.best.every((w) => windowLength(w) === frame.par)).toBe(true);
        expect(frame.best.every((w) => inBand(frame, w))).toBe(true);
    });

    it('отклоняет кадр, где ни одно окно не попадает в диапазон', () => {
        expect(() => buildFrame(spec({ targetLo: 900, targetHi: 999 }))).toThrow(/ни одно окно/);
    });

    it('отклоняет кадр, где годится «не открывать затвор»', () => {
        expect(() => buildFrame(spec({ targetLo: 0, targetHi: 11 }))).toThrow(/нулевая экспозиция/);
    });

    it('отклоняет кадр, где все подходящие окна одной длины', () => {
        // Постоянная яркость: площадь строго пропорциональна времени, значит
        // в узкий диапазон попадает ровно одна длина.
        expect(() => buildFrame(spec({ brightness: [4, 4, 4, 4, 4], targetLo: 8, targetHi: 8 })))
            .toThrow(/одной длины/);
    });

    it('на тире 2 отклоняет уровень, где выигрывает «снимаю с начала»', () => {
        // Яркость убывает — самое быстрое окно всегда в начале. Цель взята
        // так, чтобы пар был двухминутным: иначе первой сработает проверка на
        // слишком мелкий пар и про «нулевую минуту» мы ничего не узнаем.
        expect(() => buildFrame(spec({
            tier: 2, brightness: [9, 8, 7, 6, 5, 4, 3, 2, 1], targetLo: 16, targetHi: 18,
        }))).toThrow(/нулевой минуте/);
    });

    it('на тире 2 отклоняет постоянную яркость и пар в одну минуту', () => {
        expect(() => buildFrame(spec({ tier: 2, brightness: [5, 5, 5, 5, 5], targetLo: 5, targetHi: 12 })))
            .toThrow(/постоянная яркость|нулевой минуте|пар в одну минуту/);
    });

    it('на тире 3 требует единственный оптимум', () => {
        // Симметричная гора: оптимальных окон заведомо несколько.
        expect(() => buildFrame(spec({ tier: 3, targetLo: 8, targetHi: 11 })))
            .toThrow(/оптимальных окон/);
    });

    it('отклоняет дробную и отрицательную яркость', () => {
        expect(() => buildFrame(spec({ brightness: [1, 2.5, 3, 4] }))).toThrow(/целой/);
        expect(() => buildFrame(spec({ brightness: [1, -2, 3, 4] }))).toThrow(/целой/);
    });

    it('отклоняет перевёрнутый диапазон и цель не кратную половине', () => {
        expect(() => buildFrame(spec({ targetLo: 20, targetHi: 10 }))).toThrow(/нижняя граница/);
        expect(() => buildFrame(spec({ targetLo: 8.3, targetHi: 11 }))).toThrow(/кратны половине/);
    });

    it('отклоняет слишком короткую кривую', () => {
        expect(() => buildFrame(spec({ brightness: [3, 4] }))).toThrow(/трёх узлах/);
    });
});

describe('окна в диапазоне', () => {
    const frame = buildFrame(spec());

    it('перечисляются все и только подходящие', () => {
        const found = windowsInBand(frame);
        for (const w of found) expect(inBand(frame, w)).toBe(true);
        let count = 0;
        for (let o = 0; o <= frame.minutes; o++) {
            for (let c = o; c <= frame.minutes; c++) {
                const e = exposure2(frame.brightness, o, c);
                if (e >= frame.lo2 && e <= frame.hi2) count += 1;
            }
        }
        expect(found).toHaveLength(count);
    });

    it('самое длинное подходящее окно строго длиннее пара', () => {
        expect(frame.longest).toBeGreaterThan(frame.par);
    });
});

describe('заход', () => {
    const frame = buildFrame(spec());

    it('свежий заход — затвор закрыт, экспозиция ноль', () => {
        const run = createRun();
        expect(currentExposure2(frame, run)).toBe(0);
        expect(starsForRun(frame, run)).toBe(0);
    });

    it('края двигаются в пределах кадра', () => {
        let run = createRun();
        run = moveOpen(frame, run, -5);
        expect(run.open).toBe(0);
        run = moveClose(frame, run, 99);
        expect(run.close).toBe(frame.minutes);
    });

    it('открытие не может обогнать закрытие — окно схлопывается', () => {
        let run = moveClose(frame, createRun(), 3);
        run = moveOpen(frame, run, 6);
        expect(run.open).toBe(6);
        expect(run.close).toBe(6);
        expect(currentExposure2(frame, run)).toBe(0);
    });

    it('закрытие не уезжает левее открытия', () => {
        let run = moveOpen(frame, createRun(), 4);
        run = moveClose(frame, run, 1);
        expect(run.close).toBe(4);
    });

    it('после снимка края замирают', () => {
        let run = shoot(moveClose(frame, createRun(), 3));
        const frozen = moveClose(frame, run, 7);
        expect(frozen.close).toBe(3);
        run = moveOpen(frame, run, 2);
        expect(run.open).toBe(0);
    });

    it('повторный снимок ничего не меняет', () => {
        const once = shoot(moveClose(frame, createRun(), 3));
        expect(shoot(once)).toEqual(once);
    });
});

describe('звёзды', () => {
    const frame = buildFrame(spec());
    const shotOf = (open: number, close: number) =>
        shoot(moveClose(frame, moveOpen(frame, createRun(), open), close));

    it('оптимальное окно — три звезды', () => {
        const best = frame.best[0];
        const run = shotOf(best.open, best.close);
        expect(isInBand(frame, run)).toBe(true);
        expect(starsForRun(frame, run)).toBe(3);
    });

    it('на минуту длиннее — две', () => {
        const longer = windowsInBand(frame).find((w) => windowLength(w) === frame.par + 1);
        expect(longer).toBeDefined();
        expect(starsForRun(frame, shotOf(longer!.open, longer!.close))).toBe(2);
    });

    it('мимо диапазона — ноль, даже если окно короткое', () => {
        const run = shotOf(0, 0);
        expect(isInBand(frame, run)).toBe(false);
        expect(starsForRun(frame, run)).toBe(0);
    });

    it('переcвет тоже ноль, а не «почти»', () => {
        const run = shotOf(0, frame.minutes);
        expect(currentExposure2(frame, run)).toBeGreaterThan(frame.hi2);
        expect(starsForRun(frame, run)).toBe(0);
    });

    it('до снимка звёзд нет, как бы удачно ни стояли края', () => {
        const best = frame.best[0];
        const aiming = moveClose(frame, moveOpen(frame, createRun(), best.open), best.close);
        expect(isInBand(frame, aiming)).toBe(true);
        expect(starsForRun(frame, aiming)).toBe(0);
    });

    it('windowOf отдаёт ровно те края, что выставлены', () => {
        const run = moveClose(frame, moveOpen(frame, createRun(), 2), 5);
        expect(windowOf(run)).toEqual({ open: 2, close: 5 });
    });
});

describe('набор уровней', () => {
    it('все шесть собираются', () => {
        expect(EXPOSURE_LEVELS).toHaveLength(6);
    });

    it('идентификаторы уникальны', () => {
        const ids = EXPOSURE_LEVELS.map((l) => l.level_id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('пар каждого уровня подтверждается независимым перебором', () => {
        for (const frame of EXPOSURE_LEVELS) {
            expect(frame.par).toBe(bruteForcePar(frame));
        }
    });

    it('на каждом уровне достижимы все три оценки', () => {
        for (const frame of EXPOSURE_LEVELS) {
            const lengths = new Set(windowsInBand(frame).map(windowLength).filter((l) => l > 0));
            expect(lengths.has(frame.par)).toBe(true);
            // Пар+1 — это и есть «две звезды»: без него оценка недостижима.
            expect(lengths.has(frame.par + 1)).toBe(true);
            expect(frame.longest).toBeGreaterThan(frame.par);
        }
    });

    it('со второго тира наивное «снимаю с начала» не выигрывает', () => {
        for (const frame of EXPOSURE_LEVELS.filter((l) => l.tier >= 2)) {
            expect(frame.best.every((w) => w.open > 0)).toBe(true);
        }
    });

    it('на третьем тире оптимум единственный', () => {
        for (const frame of EXPOSURE_LEVELS.filter((l) => l.tier === 3)) {
            expect(frame.best).toHaveLength(1);
        }
    });

    it('сложность растёт: тиры не убывают по ходу списка', () => {
        const tiers = EXPOSURE_LEVELS.map((l) => l.tier);
        expect([...tiers].sort((a, b) => a - b)).toEqual(tiers);
    });

    it('во «Вспышке» самое яркое место — ловушка, а не ответ', () => {
        const flash = getFrameById('ex-4')!;
        const peak = flash.brightness.indexOf(Math.max(...flash.brightness));
        // Двухминутное окно вокруг вспышки перелетает цель…
        expect(exposure2(flash.brightness, peak - 1, peak + 1)).toBeGreaterThan(flash.hi2);
        // …а верное окно её вовсе не задевает.
        expect(flash.best[0].open).toBeGreaterThan(peak);
    });

    it('поиск по id работает и не находит чужого', () => {
        expect(getFrameById('ex-1')?.title).toBe('Первый кадр');
        expect(getFrameById('rb-1')).toBeUndefined();
    });
});
