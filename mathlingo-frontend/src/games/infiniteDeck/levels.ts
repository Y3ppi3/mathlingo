// src/games/infiniteDeck/levels.ts
//
// Шесть раскладов. Коридоры и цели подобраны перебором так, чтобы выполнялось
// всё сразу: цель достижима хотя бы при одном x, со второго тира какой-то x
// обязательно тупиковый, с третьего — оптимальный набор разваливается при
// «очевидном» порядке, и ни одна достижимая сумма не лежит к границе ближе
// чем на 0,001 (запас точности — 1e-6).
//
// Пар нигде не прописан руками: его считает перебор по подмножествам.
import { buildDeck, type DeckLevel, type DeckSpec } from './deck';

const RAW: DeckSpec[] = [
    {
        level_id: 'dk-1',
        title: 'Первая рука',
        tier: 1,
        story: 'Карты — члены ряда при x = 1/2. Соберите сумму в цель, потратив как можно меньше карт.',
        coefficients: [1, 1, 1, 1, 1],
        xOptions: [0.5],
        corridorLo: -1,
        corridorHi: 2,
        targetLo: 1.62,
        targetHi: 1.7,
    },
    {
        level_id: 'dk-2',
        title: 'Какой множитель',
        tier: 2,
        story: 'Тот же набор, но x выбираете вы. При x = 1 карты перестают убывать, и до цели уже не добраться.',
        coefficients: [1, 1, 1, 1, 1],
        xOptions: [0.5, 0.75, 1],
        corridorLo: -1,
        corridorHi: 2.2,
        targetLo: 1.7,
        targetHi: 1.8,
    },
    {
        level_id: 'dk-3',
        title: 'Радиус',
        tier: 2,
        story: 'Шесть карт вида xᵏ и узкий коридор. Слишком большой x делает карты неподъёмными — их просто некуда положить.',
        coefficients: [1, 1, 1, 1, 1, 1],
        xOptions: [1 / 3, 0.5, 2 / 3, 1.25],
        corridorLo: -1,
        corridorHi: 1.55,
        targetLo: 1.45,
        targetHi: 1.52,
    },
    {
        level_id: 'dk-4',
        title: 'Знак меняет всё',
        tier: 3,
        story: 'Карты чередуют знак. Тот же набор в другом порядке выводит сумму за коридор — попробуйте начать не с самой большой.',
        coefficients: [1, -1, 1, -1, 1],
        xOptions: [0.5],
        corridorLo: -0.2,
        corridorHi: 1.2,
        targetLo: 0.55,
        targetHi: 0.63,
    },
    {
        level_id: 'dk-5',
        title: 'Тесный коридор',
        tier: 3,
        story: 'Границы сдвинулись почти вплотную к нулю и единице. Места для манёвра почти нет — порядок придётся продумывать заранее.',
        coefficients: [1, -1, 1, -1, 1, -1],
        xOptions: [0.5],
        corridorLo: -0.1,
        corridorHi: 1.1,
        targetLo: 0.68,
        targetHi: 0.73,
    },
    {
        level_id: 'dk-6',
        title: 'Знак и радиус',
        tier: 4,
        story: 'Оба слоя сразу: сначала выбрать x, потом выстроить порядок. При x = 1,2 знакочередующиеся карты растут, и коридор не пройти.',
        coefficients: [1, -1, 1, -1, 1, -1],
        xOptions: [1 / 3, 0.5, 2 / 3, 1.2],
        corridorLo: -0.3,
        corridorHi: 1.1,
        targetLo: 0.6,
        targetHi: 0.7,
    },
];

export const DECK_LEVELS: DeckLevel[] = RAW.map(buildDeck);

export const getDeckById = (levelId: string): DeckLevel | undefined =>
    DECK_LEVELS.find((l) => l.level_id === levelId);
