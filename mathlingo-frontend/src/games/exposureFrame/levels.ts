// src/games/exposureFrame/levels.ts
//
// Шесть кадров «Выдержки». Цели подобраны перебором так, чтобы у каждого
// уровня выполнялось всё сразу: решение существует, наивное «снимаю с начала»
// не выигрывает, достижимы все три оценки (пар, пар+1 и длиннее), а на тире 3
// оптимальное окно единственно. Проверки живут в buildFrame и падают громко —
// правка яркости не может тихо испортить уровень.
//
// Пар нигде не прописан руками: его считает перебор окон.
import { buildFrame, type Frame, type FrameSpec } from './frame';

const RAW: FrameSpec[] = [
    {
        level_id: 'ex-1',
        title: 'Первый кадр',
        tier: 1,
        story: 'Ровный свет, широкая цель. Подходящих окон много — важно просто почувствовать, как площадь набирается.',
        brightness: [2, 3, 4, 5, 6, 5, 4, 3, 2],
        targetLo: 8,
        targetHi: 11,
    },
    {
        level_id: 'ex-2',
        title: 'Свет в середине',
        tier: 2,
        story: 'Яркость растёт к середине и спадает. Где окно той же длины наберёт больше?',
        brightness: [1, 1, 2, 4, 7, 9, 7, 4, 2, 1, 1],
        targetLo: 24,
        targetHi: 27,
    },
    {
        level_id: 'ex-3',
        title: 'Два окна',
        tier: 2,
        story: 'Ранний бугор заметен первым, но настоящий свет приходит позже.',
        brightness: [2, 5, 3, 1, 1, 4, 8, 9, 5, 2],
        targetLo: 24,
        targetHi: 27.5,
    },
    {
        level_id: 'ex-4',
        title: 'Вспышка',
        tier: 3,
        story: 'Посреди кадра — короткая вспышка. Самое яркое место не всегда лучшее: цель тут не «побольше», а «в диапазон».',
        brightness: [2, 2, 3, 12, 3, 3, 4, 5, 6, 5, 3],
        targetLo: 11,
        targetHi: 14,
    },
    {
        level_id: 'ex-5',
        title: 'Долгий вечер',
        tier: 3,
        story: 'Двенадцать минут и один пологий подъём. Считать придётся аккуратно.',
        brightness: [1, 2, 3, 5, 8, 11, 9, 6, 4, 3, 2, 2, 1],
        targetLo: 38,
        targetHi: 42,
    },
    {
        level_id: 'ex-6',
        title: 'Узкая цель',
        tier: 3,
        story: 'Диапазон тесный, промахнуться легко. Зато и подходящих окон всего несколько.',
        brightness: [3, 4, 6, 9, 12, 10, 7, 5, 4, 3],
        targetLo: 30,
        targetHi: 34,
    },
];

export const EXPOSURE_LEVELS: Frame[] = RAW.map(buildFrame);

export const getFrameById = (levelId: string): Frame | undefined =>
    EXPOSURE_LEVELS.find((l) => l.level_id === levelId);
