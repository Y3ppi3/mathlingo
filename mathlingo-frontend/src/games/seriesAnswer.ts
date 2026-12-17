// src/games/seriesAnswer.ts — значение ответа в «Наполнении» (масштаб сосуда).
import { math } from '../utils/mathEngine';

/** Числовое значение варианта ответа («π²/6», «ln 2», «0.5»); словесный — null. */
export function seriesAnswerValue(label: string): number | null {
    const expr = label.replace(/−/g, '-').replace(/π/g, 'pi').replace(/²/g, '^2')
        .replace(/^ln\s*(\d+(?:\.\d+)?)$/, 'log($1)').trim();
    try {
        const v = Number(math.evaluate(expr));
        return Number.isFinite(v) ? v : null;
    } catch {
        return null;
    }
}
