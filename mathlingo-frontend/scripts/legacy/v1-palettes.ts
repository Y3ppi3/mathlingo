// АРХИВ (Чубзик V1): палитры первой версии, нужны только
// scripts/legacy/export-brand-v1.tsx. Приложение использует
// src/components/mascot/catalog.ts (V2).
// Палитры Чубзика из утверждённых референсов (src/assets/reference/).
// Контур, кожа и румянец общие у бирюзовой и оранжевой; «ночная» — тёмная
// шёрстка с бирюзовым хохолком (вариант для тёмных поверхностей).
export type ChubzikPalette = 'teal' | 'orange' | 'midnight';
export type ChubzikVariant = 'classic' | 'emo';

export interface ChubzikColors {
    ink: string;
    face: string;
    shade: string;
    accent: string;
    accentLight: string;
    iris: string;
    irisLight: string;
    paw: string;
    blush: string;
    mouth: string;
    /** Цвет знаков «?» и «z». */
    mark: string;
    /** Чёлка emo-варианта. */
    fringe: string;
    /** Линии внутри мордочки (глаза-дуги, рот, нос): на тёмной шёрстке — светлые. */
    line: string;
    smallPupil?: boolean;
}

export const CHUBZIK_PALETTES: Record<ChubzikPalette, ChubzikColors> = {
    teal: {
        ink: '#123A42', face: '#FDF8EE', shade: '#EDE5D8', accent: '#3CD3BE', accentLight: '#A4F1E4',
        iris: '#27B3A2', irisLight: '#86E6D7', paw: '#FDF8EE', blush: '#F8B9A3', mouth: '#EE7B86',
        mark: '#1FA393', fringe: '#1E2A33', line: '#123A42',
    },
    orange: {
        ink: '#4A2A12', face: '#FFF8EC', shade: '#F2E5CF', accent: '#F6A431', accentLight: '#FFD592',
        iris: '#E8921F', irisLight: '#FFC977', paw: '#FFF8EC', blush: '#F8B9A3', mouth: '#EE7B86',
        mark: '#E8921F', fringe: '#3A2418', line: '#4A2A12',
    },
    midnight: {
        ink: '#0E1A22', face: '#2C3541', shade: '#232B35', accent: '#3CD3BE', accentLight: '#A4F1E4',
        iris: '#F4F7F8', irisLight: '#F4F7F8', paw: '#2C3541', blush: 'transparent', mouth: '#EE7B86',
        mark: '#3CD3BE', fringe: '#121A21', line: '#F4F7F8', smallPupil: true,
    },
};

export const CHUBZIK_VIEWBOX = { width: 220, height: 200 } as const;
