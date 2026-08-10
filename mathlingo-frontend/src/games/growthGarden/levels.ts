// src/games/growthGarden/levels.ts
//
// Пять грядок. Прогрессия по разделу 3 роадмапа, переложенная на форму
// «ставка на перегиб»:
//   тир 1 — одно растение, подписан прирост и подсказана половина предела;
//   тир 2 — подсказки половины нет; появляется грядка, где перегиб УЖЕ ПОЗАДИ
//           на видимом отрезке, и грядка из двух растений сразу;
//   тир 3 — три растения, приростов не видно, считать половину самому.
//
// Тир 4 роадмапа («удобрение сдвигает будущую кривую») и тир 5 (престиж) сам
// роадмап выносит за MVP — их здесь нет.
//
// Каждое растение проверяется при импорте: единственный день максимального
// прироста, он же день прохождения половины предела, устойчивое округление.
import { buildPlant, type Plant, type PlantSpec } from './logistic';

export interface GardenLevelSpec {
    level_id: string;
    title: string;
    tier: number;
    story: string;
    /** Сколько дней длится наблюдение целиком. */
    totalDays: number;
    /** Сколько первых дней игрок видит до того, как делает ставку. */
    window: number;
    /** Подписывать ли прирост по дням (тиры 1–2). */
    showIncrements: boolean;
    /** Писать ли на пакетике «половина — N см» (тир 1). */
    showHalfHint: boolean;
    plants: PlantSpec[];
}

export interface GardenLevel extends Omit<GardenLevelSpec, 'plants'> {
    plants: Plant[];
}

const SPECS: GardenLevelSpec[] = [
    {
        level_id: 'gg-1',
        title: 'Фикус',
        tier: 1,
        story: 'Неделя роста видна. Удобрение сработает в полную силу в тот день, когда фикус будет расти быстрее всего.',
        totalDays: 15,
        window: 7,
        showIncrements: true,
        showHalfHint: true,
        plants: [
            { id: 'ficus', name: 'Фикус', emoji: '🪴', limit: 100, steepness: 0.8, bestDay: 9 },
        ],
    },
    {
        level_id: 'gg-2',
        title: 'Базилик',
        tier: 1,
        story: 'Другое растение — другой темп и другой предел. Правило то же.',
        totalDays: 13,
        window: 6,
        showIncrements: true,
        showHalfHint: true,
        plants: [
            { id: 'basil', name: 'Базилик', emoji: '🌿', limit: 60, steepness: 1.0, bestDay: 7 },
        ],
    },
    {
        level_id: 'gg-3',
        title: 'Тыква',
        tier: 2,
        story: 'Тыкву посадили давно и показывают целую неделю. Прежде чем ставить удобрение в будущее — посмотрите, не разогналась ли она уже.',
        totalDays: 12,
        window: 7,
        showIncrements: true,
        showHalfHint: false,
        plants: [
            { id: 'pumpkin', name: 'Тыква', emoji: '🎃', limit: 80, steepness: 0.9, bestDay: 4 },
        ],
    },
    {
        level_id: 'gg-4',
        title: 'Две грядки',
        tier: 2,
        story: 'Растут они почти одинаково — сравните столбики. Но потолки разные, а значит, и половина у каждого своя.',
        totalDays: 17,
        window: 9,
        showIncrements: true,
        showHalfHint: false,
        plants: [
            { id: 'cactus', name: 'Кактус', emoji: '🌵', limit: 120, steepness: 0.9, bestDay: 10 },
            { id: 'sunflower', name: 'Подсолнух', emoji: '🌻', limit: 200, steepness: 0.8, bestDay: 11 },
        ],
    },
    {
        level_id: 'gg-5',
        title: 'Оранжерея',
        tier: 3,
        story: 'Три растения, приростов не подписывают. Остались только высоты — и правило.',
        totalDays: 16,
        window: 7,
        showIncrements: false,
        showHalfHint: false,
        plants: [
            { id: 'bamboo', name: 'Бамбук', emoji: '🎋', limit: 200, steepness: 1.0, bestDay: 8 },
            { id: 'ficus', name: 'Фикус', emoji: '🪴', limit: 100, steepness: 0.8, bestDay: 9 },
            { id: 'palm', name: 'Пальма', emoji: '🌴', limit: 180, steepness: 0.6, bestDay: 10 },
        ],
    },
];

const buildGarden = (spec: GardenLevelSpec): GardenLevel => {
    const where = `Грядка «${spec.title}» (${spec.level_id})`;
    if (spec.window < 3) {
        throw new Error(`${where}: окно наблюдения меньше трёх дней — читать нечего.`);
    }
    if (spec.window >= spec.totalDays) {
        throw new Error(`${where}: окно наблюдения покрывает весь срок — ставить не на что.`);
    }
    if (new Set(spec.plants.map((p) => p.id)).size !== spec.plants.length) {
        throw new Error(`${where}: два растения с одинаковым id — ставки перепутаются.`);
    }
    return { ...spec, plants: spec.plants.map((plant) => buildPlant(plant, spec.totalDays)) };
};

export const GROWTH_GARDEN_LEVELS: GardenLevel[] = SPECS.map(buildGarden);

export const getLevelById = (levelId: string): GardenLevel | undefined =>
    GROWTH_GARDEN_LEVELS.find((l) => l.level_id === levelId);

export { SPECS as GROWTH_GARDEN_SPECS, buildGarden };
