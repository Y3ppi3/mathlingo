// src/appearance/registry.ts — реестр оформления (docs/APPEARANCE.md).
//
// Схема (светлая/тёмная/как в системе) и стиль — независимые оси: 3 × 4 = 12
// сочетаний. Classic — стиль по умолчанию и запасной вариант: неизвестное
// значение из хранилища или с сервера всегда даёт Classic. Остальные стили
// экспериментальные и включаются только явным выбором пользователя.
// Тот же список — в public/theme-init.js и в mathlingo-backend (APPEARANCE_*).
export const SCHEMES = ['light', 'dark', 'system'] as const;
export type Scheme = (typeof SCHEMES)[number];

export interface StyleDef { id: string; experimental: boolean }
export const STYLES = [
    { id: 'classic', experimental: false },
    { id: 'glass', experimental: true },     // Liquid Glass: полупрозрачные поверхности
    { id: 'soft', experimental: true },      // Soft UI: мягкие объёмные тени
    { id: 'minimal', experimental: true },   // Minimal: без теней и градиентов
] as const satisfies readonly StyleDef[];
export type StyleId = (typeof STYLES)[number]['id'];

// Акцент — только из списка; контраст белого текста на каждом ≥ 4.5:1
// проверен в appearance.test.ts (никакого произвольного цвета или CSS).
export const ACCENTS = {
    indigo: '93 95 239',   // #5D5FEF — фирменный, как раньше
    violet: '124 58 237',  // #7C3AED
    teal: '15 118 110',    // #0F766E
    rose: '190 18 60',     // #BE123C
} as const;
export type Accent = keyof typeof ACCENTS;

export const MOTIONS = ['system', 'reduced'] as const;          // «как в системе» / «уменьшить»
export type Motion = (typeof MOTIONS)[number];
export const TRANSPARENCIES = ['system', 'reduced'] as const;
export type Transparency = (typeof TRANSPARENCIES)[number];

export interface Appearance { scheme: Scheme; style: StyleId; accent: Accent; motion: Motion; transparency: Transparency }

export const DEFAULT_APPEARANCE: Appearance = {
    scheme: 'system', style: 'classic', accent: 'indigo', motion: 'system', transparency: 'system',
};

const pick = <T extends string>(allowed: readonly T[], v: unknown, fallback: T): T =>
    (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback);

/** Любой вход → корректные настройки; неизвестное заменяется значением по умолчанию. */
export function normalize(raw: unknown): Appearance {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    return {
        scheme: pick(SCHEMES, o.scheme, DEFAULT_APPEARANCE.scheme),
        style: pick(STYLES.map((s) => s.id), o.style, 'classic'),
        accent: pick(Object.keys(ACCENTS) as Accent[], o.accent, 'indigo'),
        motion: pick(MOTIONS, o.motion, 'system'),
        transparency: pick(TRANSPARENCIES, o.transparency, 'system'),
    };
}

export const sameAppearance = (a: Appearance, b: Appearance) =>
    a.scheme === b.scheme && a.style === b.style && a.accent === b.accent && a.motion === b.motion && a.transparency === b.transparency;
