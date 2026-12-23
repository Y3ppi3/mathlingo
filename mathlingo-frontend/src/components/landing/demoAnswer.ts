// Проверка ответа демо-уравнения лендинга (3x + 5 = 20) — целиком в браузере.

export const DEMO_HINTS = 3;

/** Проверка ответа демо-уравнения. Принимает «5», «x = 5», «5,0», «15/3». */
export function checkDemoAnswer(raw: string): 'empty' | 'invalid' | 'wrong' | 'right' {
    const text = raw.trim().replace(/^x\s*=\s*/i, '').replace(/\s+/g, '').replace(',', '.');
    if (!text) return 'empty';
    const m = /^(-?\d+(?:\.\d+)?)(?:\/(-?\d+(?:\.\d+)?))?$/.exec(text);
    if (!m) return 'invalid';
    const value = m[2] !== undefined ? Number(m[1]) / Number(m[2]) : Number(m[1]);
    if (!Number.isFinite(value)) return 'invalid';
    return Math.abs(value - 5) < 1e-9 ? 'right' : 'wrong';
}

