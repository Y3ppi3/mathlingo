// src/games/windThrow/levels.ts
//
// Шесть прогнозов. Цели подобраны перебором так, чтобы выполнялось всё сразу:
// точное попадание существует; со второго тира ответ не сводится к «бросить
// сразу и посильнее», точных попаданий немного (наугад не берётся) и есть чем
// заметно промахнуться; с третьего тира точное попадание единственно.
//
// Всё считается в целых: ветер целый в узлах, снос — сумма трапеций в
// удвоенных единицах. Поэтому «ровно ноль» здесь ровно ноль.
import { buildWind, type WindLevel, type WindSpec } from './wind';

const THREE = [
    { label: 'слабо', duration: 2 },
    { label: 'средне', duration: 4 },
    { label: 'сильно', duration: 6 },
];

const RAW: WindSpec[] = [
    {
        level_id: 'wt-1',
        title: 'Затишье',
        tier: 1,
        story: 'Ветер дует только в начале, дальше штиль. Найдите окно, где сносить уже нечему.',
        wind: [0, 2, 3, 2, 0, 0, 0, 0],
        strengths: [{ label: 'слабо', duration: 2 }, { label: 'средне', duration: 4 }],
        targetDrift: 0,
    },
    {
        level_id: 'wt-2',
        title: 'Ветер меняет сторону',
        tier: 2,
        story: 'Сначала вправо, потом влево. Снос нужен нулевой — значит, окно должно захватить и горб, и яму поровну.',
        wind: [0, 3, 0, -3, 0, 2, 3, 1, 0],
        strengths: THREE,
        targetDrift: 0,
    },
    {
        level_id: 'wt-3',
        title: 'Небольшой снос',
        tier: 2,
        story: 'Теперь цель не ноль: мишень стоит чуть правее, и снести должно ровно на единицу.',
        wind: [1, 2, 1, -2, -1, 0, 2, 3, 1, 0],
        strengths: THREE,
        targetDrift: 1,
    },
    {
        level_id: 'wt-4',
        title: 'Влево на две',
        tier: 3,
        story: 'Симметричный прогноз: сначала горб вправо, потом такая же яма влево. Нужен снос против ветра начала.',
        wind: [0, 2, 4, 2, 0, -2, -4, -2, 0, 1, 2],
        strengths: THREE,
        targetDrift: -2,
    },
    {
        level_id: 'wt-5',
        title: 'Половина',
        tier: 3,
        story: 'Снос не обязан быть целым: площадь трапеции легко даёт половину. Цель — ровно две с половиной.',
        wind: [2, 1, -1, -2, 0, 3, 2, -1, -3, 0, 1, 2],
        strengths: THREE,
        targetDrift: 2.5,
    },
    {
        level_id: 'wt-6',
        title: 'Долгий прогноз',
        tier: 4,
        story: 'Четырнадцать минут и три смены направления. Верный бросок здесь один, и он не там, где кажется.',
        wind: [0, 1, 3, 1, -2, -3, -1, 2, 4, 2, -1, -2, 0, 1],
        strengths: THREE,
        targetDrift: -2.5,
    },
];

export const WIND_LEVELS: WindLevel[] = RAW.map(buildWind);

export const getWindById = (levelId: string): WindLevel | undefined =>
    WIND_LEVELS.find((l) => l.level_id === levelId);
