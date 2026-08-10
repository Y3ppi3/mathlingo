// src/games/integratorShield/levels.ts
//
// Пять волн. Прогрессия по разделу 3 роадмапа, переложенная на форму «плитки»:
//   тир 1 — один удар, потом два далёких: базовое «набери запас заранее»;
//   тир 2 — удары впритык (заряжать приходится задолго до первого), затем
//           тесный накопитель (залил заранее — потерял);
//   тир 3 — четыре удара, накопитель мал, а запас переходит из удара в удар.
//
// Тир 4 роадмапа (несколько линий атаки) и тир 5 (бюджет, восстанавливающийся
// по ходу) сам роадмап выносит за MVP — их здесь нет.
//
// Каждая волна проверяется при импорте: она проходима, оптимум равен суммарному
// урону, и со второго тира «залей всё с первой минуты» обязано проваливаться.
import { buildWave, type Wave, type WaveSpec } from './wave';

const SPECS: WaveSpec[] = [
    {
        level_id: 'is-1',
        title: 'Первый залп',
        tier: 1,
        story: 'Один удар на четвёртой минуте. Заряд копится слева направо — к моменту удара запаса должно хватить.',
        minutes: 6,
        perMinute: 3,
        capacity: 12,
        budget: 9,
        hits: [{ minute: 4, damage: 6, label: 'Залп' }],
    },
    {
        level_id: 'is-2',
        title: 'Два фронта',
        tier: 1,
        story: 'Два удара далеко друг от друга. Запас, оставшийся от первого, переходит ко второму — терять его незачем.',
        minutes: 8,
        perMinute: 3,
        capacity: 10,
        budget: 18,
        hits: [
            { minute: 3, damage: 6, label: 'Разведка' },
            { minute: 7, damage: 9, label: 'Основной' },
        ],
    },
    {
        level_id: 'is-3',
        title: 'Впритык',
        tier: 2,
        story: 'Удары идут подряд, а между ними всего минута зарядки. Значит, ко второму надо копить ещё до первого.',
        minutes: 6,
        perMinute: 3,
        capacity: 14,
        budget: 17,
        hits: [
            { minute: 5, damage: 6, label: 'Таран' },
            { minute: 6, damage: 9, label: 'Добивание' },
        ],
    },
    {
        level_id: 'is-4',
        title: 'Тесный накопитель',
        tier: 2,
        story: 'Накопитель держит всего шесть. Всё, что зарядили сверх него, утекает — заряжать заранее больше не выйдет.',
        minutes: 8,
        perMinute: 4,
        capacity: 6,
        budget: 18,
        hits: [
            { minute: 3, damage: 5, label: 'Пробник' },
            { minute: 6, damage: 6, label: 'Волна' },
            { minute: 8, damage: 4, label: 'Хвост' },
        ],
    },
    {
        level_id: 'is-5',
        title: 'Ночной штурм',
        tier: 3,
        story: 'Четыре удара, тесный накопитель и ни одной лишней минуты. Считайте запас на каждую минуту вперёд.',
        minutes: 10,
        perMinute: 3,
        capacity: 10,
        budget: 28,
        hits: [
            { minute: 3, damage: 4, label: 'Прощупывание' },
            { minute: 5, damage: 7, label: 'Первый вал' },
            { minute: 6, damage: 5, label: 'Второй вал' },
            { minute: 9, damage: 8, label: 'Штурм' },
        ],
    },
];

export const INTEGRATOR_SHIELD_LEVELS: Wave[] = SPECS.map(buildWave);

export const getLevelById = (levelId: string): Wave | undefined =>
    INTEGRATOR_SHIELD_LEVELS.find((level) => level.level_id === levelId);

export { SPECS as INTEGRATOR_SHIELD_SPECS };
