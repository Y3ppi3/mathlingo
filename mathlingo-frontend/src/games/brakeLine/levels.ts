// src/games/brakeLine/levels.ts
//
// Шесть трасс. Пределы скорости не прописаны руками — они выводятся из профиля
// по второй разности (чем круче меняется наклон, тем ниже разрешённая
// скорость), а оптимальный план считает buildTrack обратным проходом.
//
// Профили подобраны так, чтобы со второго тира выполнялось главное условие
// задачи: где-то обязательно приходится **тормозить заранее** — то есть
// обратный проход опускает потолок ниже предела участка, и «еду по знакам»
// перестаёт работать.
import { buildTrack, type Track, type TrackSpec } from './track';

const RAW: TrackSpec[] = [
    {
        level_id: 'bl-1',
        title: 'Одна шпилька',
        tier: 1,
        story: 'Прямая, резкий поворот посередине и снова прямая. Сбросить скорость за один участок не выйдет — тормоз ограничен.',
        profile: [0, 0, 0, 0, 3, 0, 0, 0, 0],
        maxSpeed: 9,
        curvaturePenalty: 1,
        startSpeed: 3,
        accelUp: 1,
        brakeDown: 2,
    },
    {
        level_id: 'bl-2',
        title: 'Две шпильки',
        tier: 2,
        story: 'Два поворота разной крутизны. Ко второму, более тесному, готовиться придётся сильно заранее.',
        profile: [0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 0],
        maxSpeed: 9,
        curvaturePenalty: 1,
        startSpeed: 3,
        accelUp: 1,
        brakeDown: 2,
    },
    {
        level_id: 'bl-3',
        title: 'Извилистая',
        tier: 2,
        story: 'Череда поворотов без длинных прямых: разогнаться толком негде, зато и тормозить каждый раз по чуть-чуть.',
        profile: [0, 1, 3, 2, 0, 1, 3, 1, 0, 0, 1, 0],
        maxSpeed: 9,
        curvaturePenalty: 1,
        startSpeed: 3,
        accelUp: 1,
        brakeDown: 2,
    },
    {
        level_id: 'bl-4',
        title: 'Перегибы без вершин',
        tier: 3,
        story: 'Трасса всё время идёт вверх, вершин нет вовсе. Но наклон меняется рывками — и как раз в этих местах она и закручивается.',
        profile: [0, 0, 0, 2, 4, 4, 4, 7, 10, 10, 10, 10],
        maxSpeed: 9,
        curvaturePenalty: 1,
        startSpeed: 2,
        accelUp: 1,
        brakeDown: 2,
    },
    {
        level_id: 'bl-5',
        title: 'Пила',
        tier: 3,
        story: 'Три одинаковых зубца подряд. Между ними места ровно столько, чтобы успеть разогнаться и снова сбросить.',
        profile: [0, 0, 3, 0, 0, 3, 0, 0, 3, 0, 0, 0],
        maxSpeed: 9,
        curvaturePenalty: 1,
        startSpeed: 3,
        accelUp: 1,
        brakeDown: 2,
    },
    {
        level_id: 'bl-6',
        title: 'Полный круг',
        tier: 4,
        story: 'Машина мощнее: тормоз сильнее, разгон тот же. Четыре поворота, и самый тесный — в середине.',
        profile: [0, 0, 3, 0, 0, 4, 0, 0, 2, 0, 0, 3, 0, 0],
        maxSpeed: 10,
        curvaturePenalty: 1,
        startSpeed: 4,
        accelUp: 1,
        brakeDown: 3,
    },
];

export const BRAKE_TRACKS: Track[] = RAW.map(buildTrack);

export const getTrackById = (levelId: string): Track | undefined =>
    BRAKE_TRACKS.find((t) => t.level_id === levelId);
