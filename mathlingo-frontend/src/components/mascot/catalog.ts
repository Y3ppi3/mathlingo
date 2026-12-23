// src/components/mascot/catalog.ts
//
// Каталог Чубзика V2 — только данные, без JSX. Рендерер (Chubzik.tsx)
// собирает персонажа из слоёв: тело (палитра) → стиль (аксессуары) →
// лицо (выражение) → реквизит (активность) → движение (CSS). Поэтому
// 9 палитр × 8 стилей × 40 выражений × 25 движений не требуют отдельного
// файла на каждое сочетание.
//
// Id палитр и стилей совпадают с User.MASCOT_PALETTES / MASCOT_STYLES на
// бэкенде (app/models.py): сервер принимает только их.

// ---------------------------------------------------------------- палитры

export interface MascotColors {
    /** Тело и голова. */
    body: string;
    /** Мягкая тень на теле. */
    shade: string;
    /** Хохолок, уши, лапки. */
    accent: string;
    accentLight: string;
    accentDark: string;
    /** Радужка и зрачок. */
    iris: string;
    pupil: string;
    /** Внешний контур. */
    outline: string;
    /** Черты лица (рот, нос, усы на лице, брови). */
    line: string;
    cheek: string;
    highlight: string;
    /** Усы: выходят за контур, поэтому должны читаться и на светлом, и на тёмном фоне. */
    whisker: string;
    /** Тёмные аксессуары стилей (эмо, наушники). */
    accessory: string;
    accessoryLight: string;
}

export const MASCOT_PALETTES = [
    'classic', 'ginger', 'dark', 'lavender', 'rose', 'ocean', 'mint', 'golden', 'monochrome',
] as const;
export type MascotPalette = (typeof MASCOT_PALETTES)[number];

export const PALETTE_COLORS: Record<MascotPalette, MascotColors> = {
    classic: {
        body: '#FFFAF0', shade: '#E1E8EA', accent: '#3DD5C7', accentLight: '#A4F0E7', accentDark: '#1DA89B',
        iris: '#25C4B5', pupil: '#0D3440', outline: '#0E3A45', line: '#0E3A45', cheek: '#F8BC9C',
        whisker: '#0E3A45', highlight: '#FFFFFF', accessory: '#243039', accessoryLight: '#4A5A68',
    },
    ginger: {
        body: '#FFF4E2', shade: '#F1DBBA', accent: '#FFA335', accentLight: '#FFD592', accentDark: '#D8761A',
        iris: '#E98A1F', pupil: '#3B220F', outline: '#5A2F14', line: '#5A2F14', cheek: '#F7A68C',
        whisker: '#5A2F14', highlight: '#FFFFFF', accessory: '#2E2622', accessoryLight: '#5B4B42',
    },
    dark: {
        body: '#3C4752', shade: '#2D363F', accent: '#71879A', accentLight: '#A8BBCA', accentDark: '#4E6070',
        iris: '#86D3E2', pupil: '#0B1216', outline: '#0B1419', line: '#E9F0F3', cheek: '#C88C93',
        whisker: '#A8BBCA', highlight: '#FFFFFF', accessory: '#151B20', accessoryLight: '#5C6C78',
    },
    lavender: {
        body: '#FCF8FF', shade: '#E7DEF4', accent: '#B79BEC', accentLight: '#DDCDFA', accentDark: '#8C6DCF',
        iris: '#9A7CE0', pupil: '#2B1C47', outline: '#3C2A5E', line: '#3C2A5E', cheek: '#F4B4CA',
        whisker: '#3C2A5E', highlight: '#FFFFFF', accessory: '#2A2238', accessoryLight: '#544870',
    },
    rose: {
        body: '#FFF6F8', shade: '#F2DDE3', accent: '#F095B7', accentLight: '#FBC8DB', accentDark: '#CF6790',
        iris: '#E07AA3', pupil: '#3A1626', outline: '#6B2E48', line: '#6B2E48', cheek: '#F59EA6',
        whisker: '#6B2E48', highlight: '#FFFFFF', accessory: '#33232B', accessoryLight: '#6A4A58',
    },
    ocean: {
        body: '#F4FAFF', shade: '#D9E8F3', accent: '#4BA4EA', accentLight: '#A2D1F7', accentDark: '#2D7BBF',
        iris: '#3B91DC', pupil: '#0D2540', outline: '#173F6B', line: '#173F6B', cheek: '#F5B5A2',
        whisker: '#173F6B', highlight: '#FFFFFF', accessory: '#1D2A3A', accessoryLight: '#47607A',
    },
    mint: {
        body: '#F6FFF8', shade: '#DBEFE2', accent: '#86D9A5', accentLight: '#C4F1D4', accentDark: '#4EB17A',
        iris: '#56BD83', pupil: '#123824', outline: '#1F5540', line: '#1F5540', cheek: '#F5B49F',
        whisker: '#1F5540', highlight: '#FFFFFF', accessory: '#1E2D26', accessoryLight: '#466456',
    },
    golden: {
        body: '#FFFBEC', shade: '#F2E4BB', accent: '#F0C34B', accentLight: '#FBE39C', accentDark: '#C7971E',
        iris: '#D8A62A', pupil: '#3A2A08', outline: '#6A4B15', line: '#6A4B15', cheek: '#F6AF90',
        whisker: '#6A4B15', highlight: '#FFFFFF', accessory: '#2D2515', accessoryLight: '#6A5734',
    },
    monochrome: {
        body: '#F8F8F8', shade: '#DFDFDF', accent: '#ABABAB', accentLight: '#D6D6D6', accentDark: '#7B7B7B',
        iris: '#8D8D8D', pupil: '#1C1C1C', outline: '#2A2A2A', line: '#2A2A2A', cheek: '#CACACA',
        whisker: '#2A2A2A', highlight: '#FFFFFF', accessory: '#222222', accessoryLight: '#5A5A5A',
    },
};

/** Цвета меток и реквизита, общие для всех палитр (жёлтые искры, сердечки). */
export const MARK_COLORS = {
    yellow: '#FFC93C',
    heart: '#F2546B',
    tear: '#7CC8F2',
    anger: '#F25C54',
    gloom: '#5B62C9',
    paper: '#FFFFFF',
    wood: '#E7B46A',
    screen: '#2A3440',
} as const;

// ---------------------------------------------------------------- стили

export const MASCOT_STYLES = [
    'classic', 'emo', 'developer', 'scientist', 'student', 'gamer', 'space', 'cozy',
] as const;
export type MascotStyle = (typeof MASCOT_STYLES)[number];

// ---------------------------------------------------------------- выражения

export type EyeKind =
    | 'open' | 'happy' | 'closed' | 'star' | 'heart' | 'spiral' | 'sparkle' | 'wide' | 'squint'
    | 'focused' | 'lookUp' | 'lookSide' | 'droop' | 'teary' | 'crying' | 'squeeze' | 'angry'
    | 'halfFlat' | 'heavy' | 'sleepy' | 'dots' | 'blank' | 'content' | 'soft' | 'sunglasses';
export type BrowKind = 'none' | 'raised' | 'worried' | 'angry' | 'oneRaised' | 'focused' | 'flat';
export type MouthKind =
    | 'cat' | 'smile' | 'smileSoft' | 'grin' | 'laugh' | 'o' | 'bigO' | 'flat' | 'frown' | 'wavy'
    | 'smirk' | 'pout' | 'gritted' | 'wail' | 'yawn' | 'tinyO';
export type CheekKind = 'normal' | 'blush' | 'none';
export type MarkKind =
    | 'none' | 'sparkle' | 'lines' | 'confetti' | 'hearts' | 'bulb' | 'exclaim' | 'question'
    | 'thought' | 'tears' | 'anger' | 'steam' | 'sweat' | 'gloom' | 'orbit' | 'z' | 'zzz' | 'sigh'
    | 'ellipsis' | 'glint' | 'swirl';
export type PoseKind = 'rest' | 'chin' | 'raise' | 'cheer' | 'hold' | 'fist' | 'chest' | 'cover';

export interface ExpressionDef {
    eyes: [EyeKind, EyeKind];
    brows: BrowKind;
    mouth: MouthKind;
    cheeks: CheekKind;
    mark: MarkKind;
    pose: PoseKind;
    /** Негативные и шуточные лица — только для галереи и необязательных
     *  взаимодействий, никогда как реакция на ошибку в обучении. */
    tone: 'positive' | 'neutral' | 'support' | 'negative';
}

const e = (
    eyes: [EyeKind, EyeKind], brows: BrowKind, mouth: MouthKind, cheeks: CheekKind,
    mark: MarkKind, pose: PoseKind, tone: ExpressionDef['tone'],
): ExpressionDef => ({ eyes, brows, mouth, cheeks, mark, pose, tone });

export const EXPRESSIONS = {
    // радость и уверенность
    neutral: e(['open', 'open'], 'none', 'cat', 'normal', 'none', 'rest', 'neutral'),
    happy: e(['happy', 'happy'], 'none', 'smile', 'normal', 'sparkle', 'rest', 'positive'),
    smiling: e(['open', 'open'], 'none', 'smileSoft', 'normal', 'none', 'rest', 'positive'),
    laughing: e(['squeeze', 'squeeze'], 'none', 'laugh', 'blush', 'lines', 'rest', 'positive'),
    excited: e(['sparkle', 'sparkle'], 'raised', 'grin', 'normal', 'lines', 'fist', 'positive'),
    celebrating: e(['star', 'star'], 'none', 'grin', 'normal', 'confetti', 'cheer', 'positive'),
    proud: e(['happy', 'happy'], 'raised', 'cat', 'normal', 'glint', 'chest', 'positive'),
    inspired: e(['lookUp', 'lookUp'], 'raised', 'smile', 'normal', 'sparkle', 'raise', 'positive'),
    love: e(['heart', 'heart'], 'none', 'smile', 'blush', 'hearts', 'rest', 'positive'),
    affectionate: e(['happy', 'happy'], 'none', 'cat', 'blush', 'hearts', 'hold', 'positive'),
    winking: e(['open', 'happy'], 'none', 'smile', 'normal', 'glint', 'rest', 'positive'),
    confident: e(['sunglasses', 'sunglasses'], 'none', 'smirk', 'normal', 'sparkle', 'rest', 'positive'),
    // мысль и удивление
    thinking: e(['lookUp', 'lookUp'], 'oneRaised', 'tinyO', 'normal', 'thought', 'chin', 'neutral'),
    curious: e(['lookSide', 'lookSide'], 'raised', 'o', 'normal', 'none', 'rest', 'neutral'),
    focused: e(['focused', 'focused'], 'focused', 'flat', 'normal', 'none', 'rest', 'neutral'),
    confused: e(['open', 'squint'], 'worried', 'wavy', 'normal', 'swirl', 'rest', 'neutral'),
    questioning: e(['open', 'open'], 'oneRaised', 'o', 'normal', 'question', 'chin', 'neutral'),
    realization: e(['wide', 'wide'], 'raised', 'smile', 'normal', 'bulb', 'raise', 'positive'),
    surprised: e(['wide', 'wide'], 'raised', 'o', 'normal', 'exclaim', 'rest', 'neutral'),
    // поддержка
    encouraging: e(['happy', 'open'], 'none', 'smile', 'normal', 'lines', 'fist', 'support'),
    caring: e(['soft', 'soft'], 'worried', 'smileSoft', 'blush', 'none', 'chest', 'support'),
    comforting: e(['content', 'content'], 'none', 'smileSoft', 'normal', 'hearts', 'hold', 'support'),
    sympathetic: e(['teary', 'teary'], 'worried', 'smileSoft', 'normal', 'none', 'rest', 'support'),
    // грусть, досада и шуточные
    sad: e(['droop', 'droop'], 'worried', 'frown', 'none', 'none', 'rest', 'negative'),
    disappointed: e(['heavy', 'heavy'], 'worried', 'flat', 'none', 'sigh', 'rest', 'negative'),
    crying: e(['crying', 'crying'], 'worried', 'wail', 'blush', 'tears', 'rest', 'negative'),
    frustrated: e(['squeeze', 'squeeze'], 'angry', 'gritted', 'blush', 'anger', 'fist', 'negative'),
    angry: e(['angry', 'angry'], 'angry', 'frown', 'normal', 'steam', 'rest', 'negative'),
    annoyed: e(['halfFlat', 'halfFlat'], 'flat', 'pout', 'normal', 'anger', 'rest', 'negative'),
    skeptical: e(['halfFlat', 'open'], 'oneRaised', 'smirk', 'normal', 'none', 'rest', 'neutral'),
    embarrassed: e(['squeeze', 'squeeze'], 'worried', 'wavy', 'blush', 'sweat', 'cover', 'neutral'),
    nervous: e(['wide', 'wide'], 'worried', 'wavy', 'normal', 'sweat', 'rest', 'neutral'),
    shocked: e(['blank', 'blank'], 'raised', 'bigO', 'none', 'gloom', 'rest', 'negative'),
    dizzy: e(['spiral', 'spiral'], 'none', 'wavy', 'normal', 'orbit', 'rest', 'neutral'),
    unimpressed: e(['dots', 'dots'], 'flat', 'flat', 'none', 'none', 'rest', 'neutral'),
    // усталость и покой
    tired: e(['heavy', 'heavy'], 'none', 'tinyO', 'normal', 'sweat', 'rest', 'neutral'),
    sleepy: e(['sleepy', 'sleepy'], 'none', 'yawn', 'normal', 'z', 'rest', 'neutral'),
    sleeping: e(['closed', 'closed'], 'none', 'cat', 'normal', 'zzz', 'rest', 'neutral'),
    relaxed: e(['content', 'content'], 'none', 'cat', 'normal', 'none', 'rest', 'positive'),
    bored: e(['halfFlat', 'halfFlat'], 'none', 'flat', 'normal', 'ellipsis', 'chin', 'neutral'),
} satisfies Record<string, ExpressionDef>;

export type MascotExpression = keyof typeof EXPRESSIONS;
export const MASCOT_EXPRESSIONS = Object.keys(EXPRESSIONS) as MascotExpression[];

// ---------------------------------------------------------------- реквизит

export const MASCOT_ACTIVITIES = [
    'none', 'book', 'pencil', 'laptop', 'notebook', 'compass', 'magnifier', 'lightbulb',
    'mug', 'blanket', 'controller', 'music', 'stars',
] as const;
export type MascotActivity = (typeof MASCOT_ACTIVITIES)[number];

// ---------------------------------------------------------------- движения

export interface MotionDef {
    /** Реквизит, который движение берёт, если активность не задана явно. */
    activity: MascotActivity;
    /** Поза лап, если выражение её не задаёт. */
    pose?: PoseKind;
    /** Метка поверх выражения (например, «zzz» у сна). */
    mark?: MarkKind;
    /** Короткая реакция (one-shot) — после неё контроллер возвращает idle. */
    oneShot?: boolean;
    /** Длительность одного цикла, мс — для контроллера и тестов. */
    duration: number;
}

export const MOTIONS = {
    idle: { activity: 'none', duration: 4200 },
    blink: { activity: 'none', duration: 4200 },
    doubleBlink: { activity: 'none', duration: 4800 },
    wave: { activity: 'none', pose: 'raise', duration: 2600 },
    bounce: { activity: 'none', duration: 900, oneShot: true },
    celebrate: { activity: 'none', pose: 'cheer', mark: 'confetti', duration: 1500, oneShot: true },
    think: { activity: 'none', pose: 'chin', mark: 'thought', duration: 3400 },
    nod: { activity: 'none', duration: 1000, oneShot: true },
    shakeHead: { activity: 'none', duration: 1000, oneShot: true },
    point: { activity: 'none', pose: 'raise', duration: 1400 },
    peek: { activity: 'none', duration: 2400 },
    surprise: { activity: 'none', mark: 'exclaim', duration: 900, oneShot: true },
    laugh: { activity: 'none', duration: 700 },
    wink: { activity: 'none', duration: 2600 },
    hug: { activity: 'none', pose: 'hold', duration: 2000 },
    read: { activity: 'book', duration: 3200 },
    write: { activity: 'pencil', duration: 1200 },
    type: { activity: 'laptop', duration: 500 },
    study: { activity: 'notebook', duration: 3600 },
    sleep: { activity: 'none', mark: 'zzz', duration: 4600 },
    wakeUp: { activity: 'none', duration: 2400, oneShot: true },
    stretch: { activity: 'none', pose: 'cheer', duration: 2600 },
    listenMusic: { activity: 'music', duration: 1200 },
    game: { activity: 'controller', duration: 600 },
    discovery: { activity: 'magnifier', mark: 'sparkle', duration: 2800 },
    // Дополнительные поведения с реквизитом.
    drawGeometry: { activity: 'compass', duration: 2400 },
    warmDrink: { activity: 'mug', duration: 3000 },
    float: { activity: 'stars', duration: 4000 },
} satisfies Record<string, MotionDef>;

export type MascotMotion = keyof typeof MOTIONS;
export const MASCOT_MOTIONS = Object.keys(MOTIONS) as MascotMotion[];

// ---------------------------------------------------------------- старое API

/** Состояния первой версии компонента (`state="waving"`) — остаются как
 *  сочетания выражения и движения, чтобы не ломать вызывающий код. */
export const LEGACY_STATES = {
    idle: ['neutral', 'idle'],
    blinking: ['neutral', 'blink'],
    waving: ['happy', 'wave'],
    happy: ['happy', 'bounce'],
    thinking: ['thinking', 'think'],
    encouraging: ['encouraging', 'nod'],
    celebrating: ['celebrating', 'celebrate'],
    confused: ['confused', 'shakeHead'],
    pointing: ['inspired', 'point'],
    sleeping: ['sleeping', 'sleep'],
} as const satisfies Record<string, readonly [MascotExpression, MascotMotion]>;

/** Старые id палитр (teal/orange/midnight) → новые. */
export const LEGACY_PALETTES: Record<string, MascotPalette> = {
    teal: 'classic', orange: 'ginger', midnight: 'dark',
};

export const DEFAULT_APPEARANCE = { palette: 'classic', style: 'classic', animations: true } as const satisfies {
    palette: MascotPalette; style: MascotStyle; animations: boolean;
};

export const isMascotPalette = (v: unknown): v is MascotPalette =>
    typeof v === 'string' && (MASCOT_PALETTES as readonly string[]).includes(v);
export const isMascotStyle = (v: unknown): v is MascotStyle =>
    typeof v === 'string' && (MASCOT_STYLES as readonly string[]).includes(v);
export const isMascotExpression = (v: unknown): v is MascotExpression =>
    typeof v === 'string' && Object.prototype.hasOwnProperty.call(EXPRESSIONS, v);
export const isMascotMotion = (v: unknown): v is MascotMotion =>
    typeof v === 'string' && Object.prototype.hasOwnProperty.call(MOTIONS, v);

/** Размер холста, в единицах viewBox (квадрат — удобно для перемещения и иконок). */
export const MASCOT_VIEWBOX = 240;
