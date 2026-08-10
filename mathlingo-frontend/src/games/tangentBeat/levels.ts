// src/games/tangentBeat/levels.ts
//
// Шесть чартов. Биты стоят в двух видах мест: в середине отрезка (наклон
// определён однозначно) и в узле (там касательной может не быть).
//
// С третьего тира обязательны сразу два условия: хотя бы один настоящий излом
// И хотя бы один узел БЕЗ излома — иначе правило «бит в узле значит излом»
// работало бы всегда, и думать снова не пришлось бы. Проверяет buildChart.
import { buildChart, type Chart, type ChartSpec } from './chart';

const seg = (index: number) => ({ kind: 'segment' as const, index });
const node = (index: number) => ({ kind: 'node' as const, index });

const RAW: ChartSpec[] = [
    {
        level_id: 'tb-1',
        title: 'Первый чарт',
        tier: 1,
        story: 'Биты стоят посреди отрезков — там наклон один и тот же по всей длине. Разметьте, куда идёт график.',
        profile: [0, 2, 4, 4, 3, 2],
        beats: [seg(0), seg(1), seg(2), seg(3), seg(4)],
        bpm: 60,
    },
    {
        level_id: 'tb-2',
        title: 'Все пять наклонов',
        tier: 2,
        story: 'Крутизна тоже считается: подъём на два и подъём на один — разные лейны.',
        profile: [0, 1, 3, 3, 1, 0, 2],
        beats: [seg(0), seg(1), seg(2), seg(3), seg(4), seg(5)],
        bpm: 60,
    },
    {
        level_id: 'tb-3',
        title: 'Повтор',
        tier: 2,
        story: 'Рисунок почти повторяется — но только почти. Считайте каждый отрезок, а не полагайтесь на память.',
        profile: [0, 2, 0, 1, 1, 3, 1],
        beats: [seg(0), seg(1), seg(2), seg(3), seg(4), seg(5)],
        bpm: 66,
    },
    {
        level_id: 'tb-4',
        title: 'Излом',
        tier: 3,
        story: 'Теперь биты попадают и в узлы. Если слева и справа наклоны разные, касательной в точке нет вовсе — это лейна «излом».',
        profile: [0, 2, 4, 1, 1, 1, 3],
        beats: [node(1), node(2), seg(2), node(4), seg(5)],
        bpm: 72,
    },
    {
        level_id: 'tb-5',
        title: 'Ложный угол',
        tier: 3,
        story: 'Узел — ещё не излом. Там, где слева и справа наклон одинаков, график идёт ровно, как ни рисуй точку.',
        profile: [1, 3, 5, 5, 2, 2, 1, 1],
        beats: [node(1), node(2), seg(3), seg(4), node(5), seg(5)],
        bpm: 72,
    },
    {
        level_id: 'tb-6',
        title: 'Плотный бит',
        tier: 4,
        story: 'Восемь битов и темп повыше. Разметить надо всё заранее — метроном не ждёт, но и торопить не станет.',
        profile: [0, 3, 3, 3, 1, 4, 4, 2, 2, 5],
        beats: [seg(0), node(2), seg(3), node(4), seg(4), node(6), seg(6), seg(8)],
        bpm: 90,
    },
];

export const BEAT_CHARTS: Chart[] = RAW.map(buildChart);

export const getChartById = (levelId: string): Chart | undefined =>
    BEAT_CHARTS.find((c) => c.level_id === levelId);
