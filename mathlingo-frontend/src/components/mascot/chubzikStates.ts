// Состояния анимации Чубзика (MASCOT_SYSTEM.md).
export const CHUBZIK_STATES = [
    'idle', 'blinking', 'waving', 'happy', 'thinking',
    'encouraging', 'celebrating', 'confused', 'pointing', 'sleeping',
] as const;
export type ChubzikState = (typeof CHUBZIK_STATES)[number];

export function isChubzikState(value: unknown): value is ChubzikState {
    return typeof value === 'string' && (CHUBZIK_STATES as readonly string[]).includes(value);
}
