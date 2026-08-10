// src/games/tangentBeat/tangentBeat.test.ts
//
// Тесты «Тангенса на бите». Главное — точки, где производной НЕ СУЩЕСТВУЕТ:
// именно они отличают эту игру от «Скорости на кончиках пальцев» и «Сада»,
// где наклон всегда определён.
import { describe, expect, it } from 'vitest';
import {
    LANES, answerFor, beatX, buildChart, formatSlope, isSmoothNode, laneFor,
    missesPhrase, segmentSlope, slopeAt, starsForHits,
    type ChartSpec, type Lane,
} from './chart';
import {
    advance, beatIntervalMs, createRun, hitsOf, isComplete, isHit, mark, skip,
    start, starsForRun,
} from './engine';
import { BEAT_CHARTS, getChartById } from './levels';

const seg = (index: number) => ({ kind: 'segment' as const, index });
const node = (index: number) => ({ kind: 'node' as const, index });

const spec = (over: Partial<ChartSpec> = {}): ChartSpec => ({
    level_id: 'test', title: 'Тест', tier: 1, story: '',
    profile: [0, 2, 4, 4, 3, 2],
    beats: [seg(0), seg(1), seg(2), seg(3), seg(4)],
    bpm: 60,
    ...over,
});

describe('наклон', () => {
    const profile = [0, 2, 4, 1, 1];

    it('на отрезке — это разность соседних узлов', () => {
        expect(segmentSlope(profile, 0)).toBe(2);
        expect(segmentSlope(profile, 2)).toBe(-3);
        expect(segmentSlope(profile, 3)).toBe(0);
    });

    it('отрезка за краем нет', () => {
        expect(() => segmentSlope(profile, 4)).toThrow(/Отрезка/);
    });

    it('в середине отрезка определён однозначно', () => {
        expect(slopeAt(profile, seg(1))).toBe(2);
    });

    it('в узле с разными наклонами касательной нет', () => {
        // Узел 2: слева +2, справа −3.
        expect(slopeAt(profile, node(2))).toBeNull();
    });

    it('в узле с одинаковыми наклонами касательная есть', () => {
        // Узел 1: слева +2, справа +2.
        expect(slopeAt(profile, node(1))).toBe(2);
    });

    it('на краях графика сосед один, поэтому наклон определён', () => {
        expect(slopeAt(profile, node(0))).toBe(2);
        expect(slopeAt(profile, node(profile.length - 1))).toBe(0);
    });

    it('узла за краем нет', () => {
        expect(() => slopeAt(profile, node(9))).toThrow(/Узла/);
    });
});

describe('лейны', () => {
    it('пороги крутизны целые и точные', () => {
        expect(laneFor(3)).toBe('steepUp');
        expect(laneFor(2)).toBe('steepUp');
        expect(laneFor(1)).toBe('up');
        expect(laneFor(0)).toBe('flat');
        expect(laneFor(-1)).toBe('down');
        expect(laneFor(-2)).toBe('steepDown');
        expect(laneFor(-5)).toBe('steepDown');
    });

    it('отсутствие касательной — это отдельная лейна', () => {
        expect(laneFor(null)).toBe('kink');
        expect(LANES).toContain('kink');
    });

    it('ответ на бит — это лейна его наклона', () => {
        const profile = [0, 2, 4, 1];
        expect(answerFor(profile, seg(0))).toBe('steepUp');
        expect(answerFor(profile, node(2))).toBe('kink');
        expect(answerFor(profile, node(1))).toBe('steepUp');
    });
});

describe('координаты и узлы', () => {
    it('бит на отрезке стоит посередине', () => {
        expect(beatX(seg(2))).toBe(2.5);
        expect(beatX(node(2))).toBe(2);
    });

    it('ровный узел распознаётся', () => {
        const profile = [0, 2, 4, 1];
        expect(isSmoothNode(profile, 1)).toBe(true);
        expect(isSmoothNode(profile, 2)).toBe(false);
    });

    it('края узлами-без-излома не считаются', () => {
        const profile = [0, 2, 4, 1];
        expect(isSmoothNode(profile, 0)).toBe(false);
        expect(isSmoothNode(profile, 3)).toBe(false);
    });
});

describe('печать', () => {
    it('наклон печатается со знаком, минус типографский, ноль без знака', () => {
        expect(formatSlope(2)).toBe('+2');
        expect(formatSlope(0)).toBe('0');
        expect(formatSlope(-3)).toBe('−3');
        expect(formatSlope(-3)).not.toContain('-');
    });

    it('промахи склоняются по-русски', () => {
        expect(missesPhrase(1)).toBe('1 промах');
        expect(missesPhrase(2)).toBe('2 промаха');
        expect(missesPhrase(5)).toBe('5 промахов');
        expect(missesPhrase(11)).toBe('11 промахов');
    });
});

describe('звёзды по попаданиям', () => {
    it('всё верно — три', () => {
        expect(starsForHits(5, 5)).toBe(3);
    });

    it('один промах — две', () => {
        expect(starsForHits(4, 5)).toBe(2);
    });

    it('больше половины — одна', () => {
        expect(starsForHits(3, 5)).toBe(1);
    });

    it('меньше половины — ноль', () => {
        expect(starsForHits(2, 5)).toBe(0);
    });
});

describe('сборка чарта', () => {
    it('честный чарт собирается и знает ответы', () => {
        const chart = buildChart(spec());
        expect(chart.answers).toEqual(['steepUp', 'steepUp', 'flat', 'down', 'down']);
    });

    it('отклоняет биты не по возрастанию и повторы', () => {
        expect(() => buildChart(spec({ beats: [seg(2), seg(0), seg(3), seg(4)] })))
            .toThrow(/слева направо/);
        expect(() => buildChart(spec({ beats: [seg(0), seg(0), seg(2), seg(3)] })))
            .toThrow(/слева направо/);
    });

    it('отклоняет бит за пределами графика', () => {
        expect(() => buildChart(spec({ beats: [seg(0), seg(1), seg(2), seg(9)] })))
            .toThrow(/несуществующем отрезке/);
        expect(() => buildChart(spec({ beats: [node(0), node(1), node(2), node(9)] })))
            .toThrow(/несуществующем узле/);
    });

    it('отклоняет чарт, где все ответы одинаковы', () => {
        expect(() => buildChart(spec({
            profile: [0, 1, 2, 3, 4, 5],
            beats: [seg(0), seg(1), seg(2), seg(3)],
        }))).toThrow(/все ответы одинаковы/);
    });

    it('со второго тира требует хотя бы три разных ответа', () => {
        expect(() => buildChart(spec({
            tier: 2, profile: [0, 1, 2, 2, 3, 4], beats: [seg(0), seg(1), seg(2), seg(3)],
        }))).toThrow(/три разных ответа/);
    });

    it('с третьего тира требует настоящий излом', () => {
        expect(() => buildChart(spec({ tier: 3 }))).toThrow(/хотя бы один излом/);
    });

    it('с третьего тира требует узел БЕЗ излома', () => {
        // Все узлы здесь — изломы, «узел значит излом» работало бы всегда.
        // Разных ответов при этом три, чтобы не сработала проверка тира 2.
        expect(() => buildChart(spec({
            tier: 3, profile: [0, 2, 0, 1, 1, 3],
            beats: [node(1), node(2), seg(2), seg(3), node(4)],
        }))).toThrow(/узле без излома/);
    });

    it('отклоняет дробный график, слишком короткий чарт и странный темп', () => {
        expect(() => buildChart(spec({ profile: [0, 1.5, 3, 4, 5] }))).toThrow(/целыми/);
        expect(() => buildChart(spec({ beats: [seg(0), seg(1)] }))).toThrow(/от 4 до 10/);
        expect(() => buildChart(spec({ bpm: 5 }))).toThrow(/от 30 до 180/);
    });
});

describe('разметка и прогон', () => {
    const chart = buildChart(spec());

    it('свежий заход — ничего не размечено', () => {
        const run = createRun(chart);
        expect(run.marks.every((m) => m === null)).toBe(true);
        expect(isComplete(run)).toBe(false);
    });

    it('пока размечено не всё, метроном не запускается', () => {
        let run = mark(chart, createRun(chart), 0, 'up');
        run = start(run);
        expect(run.status).toBe('marking');
    });

    it('полная разметка запускает прогон', () => {
        let run = createRun(chart);
        chart.answers.forEach((a, i) => { run = mark(chart, run, i, a); });
        expect(isComplete(run)).toBe(true);
        run = start(run);
        expect(run.status).toBe('playing');
    });

    it('прогон доходит ровно до последнего бита', () => {
        let run = createRun(chart);
        chart.answers.forEach((a, i) => { run = mark(chart, run, i, a); });
        run = start(run);
        for (let i = 0; i < chart.beats.length + 3; i++) run = advance(chart, run);
        expect(run.played).toBe(chart.beats.length);
        expect(run.status).toBe('done');
    });

    it('промотка сразу доводит до конца', () => {
        let run = createRun(chart);
        chart.answers.forEach((a, i) => { run = mark(chart, run, i, a); });
        run = skip(chart, start(run));
        expect(run.status).toBe('done');
    });

    it('после запуска разметку менять нельзя', () => {
        let run = createRun(chart);
        chart.answers.forEach((a, i) => { run = mark(chart, run, i, a); });
        run = start(run);
        const other: Lane = chart.answers[0] === 'flat' ? 'up' : 'flat';
        expect(mark(chart, run, 0, other).marks[0]).toBe(chart.answers[0]);
    });

    it('несуществующий бит игнорируется', () => {
        expect(mark(chart, createRun(chart), 99, 'up').marks.every((m) => m === null)).toBe(true);
    });

    it('промежуток между битами считается из темпа', () => {
        expect(beatIntervalMs(chart)).toBe(1000);
        expect(beatIntervalMs({ ...chart, bpm: 120 })).toBe(500);
    });
});

describe('попадания и звёзды', () => {
    const chart = buildChart(spec());
    const play = (marks: Lane[]) => {
        let run = createRun(chart);
        marks.forEach((m, i) => { run = mark(chart, run, i, m); });
        return skip(chart, start(run));
    };

    it('вся разметка верна — три звезды', () => {
        const run = play(chart.answers);
        expect(hitsOf(chart, run)).toBe(chart.beats.length);
        expect(starsForRun(chart, run)).toBe(3);
    });

    it('один промах — две', () => {
        const marks = [...chart.answers];
        marks[0] = marks[0] === 'flat' ? 'up' : 'flat';
        const run = play(marks);
        expect(isHit(chart, run, 0)).toBe(false);
        expect(starsForRun(chart, run)).toBe(2);
    });

    it('всё мимо — ноль', () => {
        const marks = chart.answers.map((a) => (a === 'kink' ? 'flat' : 'kink')) as Lane[];
        expect(starsForRun(chart, play(marks))).toBe(0);
    });

    it('пока прогон не окончен, звёзд нет', () => {
        let run = createRun(chart);
        chart.answers.forEach((a, i) => { run = mark(chart, run, i, a); });
        expect(starsForRun(chart, start(run))).toBe(0);
    });
});

describe('набор чартов', () => {
    it('все шесть собираются', () => {
        expect(BEAT_CHARTS).toHaveLength(6);
        expect(new Set(BEAT_CHARTS.map((c) => c.level_id)).size).toBe(6);
    });

    it('тиры не убывают по ходу списка', () => {
        const tiers = BEAT_CHARTS.map((c) => c.tier);
        expect([...tiers].sort((a, b) => a - b)).toEqual(tiers);
    });

    it('ответы каждого чарта совпадают с пересчётом наклонов', () => {
        for (const chart of BEAT_CHARTS) {
            chart.beats.forEach((b, i) => {
                expect(chart.answers[i]).toBe(answerFor(chart.profile, b));
            });
        }
    });

    it('биты идут строго слева направо', () => {
        for (const chart of BEAT_CHARTS) {
            const xs = chart.beats.map(beatX);
            for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
        }
    });

    it('с третьего тира есть и излом, и узел без излома', () => {
        for (const chart of BEAT_CHARTS.filter((c) => c.tier >= 3)) {
            expect(chart.answers).toContain('kink');
            expect(chart.beats.some((b) => b.kind === 'node' && isSmoothNode(chart.profile, b.index)))
                .toBe(true);
        }
    });

    it('на младших тирах изломов нет — сначала простое', () => {
        for (const chart of BEAT_CHARTS.filter((c) => c.tier <= 2)) {
            expect(chart.answers).not.toContain('kink');
        }
    });

    it('темп в разумных пределах', () => {
        for (const chart of BEAT_CHARTS) {
            expect(chart.bpm).toBeGreaterThanOrEqual(30);
            expect(chart.bpm).toBeLessThanOrEqual(180);
        }
    });

    it('поиск по id работает и не находит чужого', () => {
        expect(getChartById('tb-1')?.title).toBe('Первый чарт');
        expect(getChartById('wt-1')).toBeUndefined();
    });
});
