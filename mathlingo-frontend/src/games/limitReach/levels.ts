// src/games/limitReach/levels.ts
//
// Шесть заходов. Цели и параметры подобраны перебором так, чтобы выполнялось
// всё сразу: цель берётся хотя бы одним генератором; со второго тира хотя бы
// один не дотягивается вовсе (иначе потолки сравнивать незачем), «бери самого
// щедрого» не срабатывает, лучший ровно один, а дотянувшихся хотя бы двое —
// иначе оценка 2★ недостижима. И ни один потолок или частичная сумма не лежит
// к цели ближе чем на 0,016 при запасе точности 1e-4.
//
// Пар (минимум шагов) нигде не прописан руками — его считает buildReach.
import { buildReach, type ReachLevel, type ReachSpec } from './generator';

const RAW: ReachSpec[] = [
    {
        level_id: 'lr-1',
        title: 'Первый заход',
        tier: 1,
        story: 'Каждый шаг даёт всё меньше. Сумма подбирается к своему потолку — и выше него не поднимется никогда.',
        target: 11,
        showCeiling: true,
        generators: [
            { label: 'А', a: 6, r: 0.5 },
            { label: 'Б', a: 4, r: 0.5 },
            { label: 'В', a: 3, r: 0.75 },
        ],
    },
    {
        level_id: 'lr-2',
        title: 'Щедрый не значит далёкий',
        tier: 2,
        story: 'А выдаёт больше всех на первом шаге. Посмотрите на потолки, прежде чем соглашаться.',
        target: 18,
        showCeiling: true,
        generators: [
            { label: 'А', a: 8, r: 0.5 },
            { label: 'Б', a: 3, r: 0.8 },
            { label: 'В', a: 4, r: 0.75 },
            { label: 'Г', a: 2, r: 0.9 },
            { label: 'Д', a: 1.5, r: 0.92 },
        ],
    },
    {
        level_id: 'lr-3',
        title: 'Почти дотянулся',
        tier: 2,
        story: 'У В потолок совсем рядом с целью — но «рядом» и «выше» это разные вещи.',
        target: 25,
        showCeiling: true,
        generators: [
            { label: 'А', a: 10, r: 0.5 },
            { label: 'Б', a: 6, r: 0.7 },
            { label: 'В', a: 3, r: 0.87 },
            { label: 'Г', a: 4, r: 0.85 },
            { label: 'Д', a: 2, r: 0.93 },
        ],
    },
    {
        level_id: 'lr-4',
        title: 'Потолки скрыты',
        tier: 3,
        story: 'Готовых потолков больше нет — считайте сами: сумма геометрического ряда равна a / (1 − r).',
        target: 30,
        showCeiling: false,
        generators: [
            { label: 'А', a: 12, r: 0.5 },
            { label: 'Б', a: 5, r: 0.8 },
            { label: 'В', a: 4, r: 0.88 },
            { label: 'Г', a: 2, r: 0.94 },
        ],
    },
    {
        level_id: 'lr-5',
        title: 'Два потолка выше цели',
        tier: 3,
        story: 'Дотянутся двое. Значит, мало понять «дотянется ли» — надо ещё прикинуть, кто быстрее.',
        target: 40,
        showCeiling: false,
        generators: [
            { label: 'А', a: 15, r: 0.6 },
            { label: 'Б', a: 8, r: 0.75 },
            { label: 'В', a: 5, r: 0.88 },
            { label: 'Г', a: 3, r: 0.93 },
        ],
    },
    {
        level_id: 'lr-6',
        title: 'Без потолка — не значит быстрее',
        tier: 4,
        story: 'У Г множитель равен единице: выплаты не убывают, потолка нет вовсе, и цель он возьмёт обязательно. Вопрос — когда.',
        target: 50,
        showCeiling: false,
        generators: [
            { label: 'А', a: 20, r: 0.5 },
            { label: 'Б', a: 6, r: 0.85 },
            { label: 'В', a: 4, r: 0.93 },
            { label: 'Г', a: 1.2, r: 1 },
        ],
    },
];

export const REACH_LEVELS: ReachLevel[] = RAW.map(buildReach);

export const getReachById = (levelId: string): ReachLevel | undefined =>
    REACH_LEVELS.find((l) => l.level_id === levelId);
