// src/games/infiniteDescent/levels.ts
//
// Шесть спусков. Пределы прочности подобраны перебором так, чтобы ни одна
// частичная сумма не подходила к пределу ближе чем на 0,008 — на пять порядков
// больше запаса точности, поэтому вердикт «верёвка выдержала» не зависит от
// арифметики с плавающей точкой.
//
// Глубина безопасного этажа нигде не прописана руками: её считает buildDescent.
import { buildDescent, type Descent, type DescentSpec } from './series';

const RAW: DescentSpec[] = [
    {
        level_id: 'id-1',
        title: 'Первый спуск',
        tier: 1,
        story: 'Добыча уполовинивается каждый этаж. Сумма подбирается к двойке и выше не поднимется — верёвка держит до самого дна.',
        series: { kind: 'geometric', scale: 1, ratio: 0.5 },
        limit: 2.5,
    },
    {
        level_id: 'id-2',
        title: 'Гармоническая ловушка',
        tier: 2,
        story: 'Добыча тает: 1, 1/2, 1/3, 1/4… Кажется, что сумма вот-вот упрётся в потолок. Она не упрётся.',
        series: { kind: 'harmonic', scale: 1 },
        limit: 3,
    },
    {
        level_id: 'id-3',
        title: 'Три четверти',
        tier: 2,
        story: 'Убывает медленнее, чем на первом спуске. Хвост геометрического ряда оценивается сверху — посчитайте, прежде чем шагнуть.',
        series: { kind: 'geometric', scale: 1, ratio: 0.75 },
        limit: 3.5,
    },
    {
        level_id: 'id-4',
        title: 'Знак спасает',
        tier: 3,
        story: 'Добыча то прибавляется, то убывает. Сумма колеблется, но размах гаснет — и самый тяжёлый момент наступает сразу, на первом этаже.',
        series: { kind: 'alternating', scale: 1, alternatingPower: 1 },
        limit: 1.05,
    },
    {
        level_id: 'id-5',
        title: 'Сходится — не значит выдержит',
        tier: 3,
        story: 'Здесь сумма 1 + 1/4 + 1/9 + … действительно сходится. Вот только её предел выше того, что держит верёвка.',
        series: { kind: 'power', scale: 1, power: 2 },
        limit: 1.5,
    },
    {
        level_id: 'id-6',
        title: 'Удвоенная жила',
        tier: 4,
        story: 'Тот же геометрический спуск, но вся добыча умножена на два. Множитель меняет и сумму, и глубину, на которой рвётся верёвка.',
        series: { kind: 'geometric', scale: 2, ratio: 2 / 3 },
        limit: 5,
    },
];

export const DESCENT_LEVELS: Descent[] = RAW.map(buildDescent);

export const getDescentById = (levelId: string): Descent | undefined =>
    DESCENT_LEVELS.find((l) => l.level_id === levelId);
