// src/games/tangentBeat/trial.ts
//
// Пробный бит перед «Первым чартом»: один бит посреди первого отрезка того же
// графика. Два шага:
//   1) куда идёт линия слева направо — вверх, прямо или вниз;
//   2) на том же отрезке «1 деление вправо, 2 вверх» — насколько круто.
// Проверка — текущие правила наклона (slopeAt + laneFor), здесь только
// сценарий и объяснения. Ошибка оставляет на том же шаге. Ни счёта, ни звёзд,
// ни прогресса: это решает компонент, модуль чистый. Никаких React/DOM.
import { LANE_TITLE, laneFor, slopeAt, type Beat, type Lane } from './chart';
import { getChartById } from './levels';

export const TRIAL_CHART_ID = 'tb-1';
const chart = getChartById(TRIAL_CHART_ID);
if (!chart) throw new Error('Пробный бит: нет чарта «Первый чарт» (tb-1)');
export const TRIAL_CHART = chart;

/** Бит посреди первого отрезка: от узла 0 к узлу 1. */
export const TRIAL_BEAT: Beat = { kind: 'segment', index: 0 };
export const TRIAL_SLOPE = slopeAt(TRIAL_CHART.profile, TRIAL_BEAT) as number;
/** Подъём на отрезке за одно деление вправо — его и показываем стрелками. */
export const TRIAL_RISE = TRIAL_SLOPE;

export type Direction = 'up' | 'flat' | 'down';
export const DIRECTIONS: Direction[] = ['up', 'flat', 'down'];
export const DIRECTION_TITLE: Record<Direction, string> = { up: 'вверх', flat: 'прямо', down: 'вниз' };

/** Направление по знаку наклона — то же правило, что делит лейны. */
export const directionOf = (lane: Lane): Direction =>
    lane === 'up' || lane === 'steepUp' ? 'up' : lane === 'flat' ? 'flat' : 'down';

/** Варианты крутизны на втором шаге: подъём на 1 и подъём на 2. */
export const STEEPNESS: Lane[] = ['up', 'steepUp'];

export interface TrialStep {
    step: 1 | 2 | 'done';
    answer: { correct: boolean; explanation: string } | null;
}

export const createTrial = (): TrialStep => ({ step: 1, answer: null });

const correctLane = (): Lane => laneFor(TRIAL_SLOPE);

export const answerDirection = (state: TrialStep, choice: Direction): TrialStep => {
    if (state.step !== 1) return state;
    const right = directionOf(correctLane());
    if (choice === right) {
        return {
            step: 2,
            answer: {
                correct: true,
                explanation: 'Верно: если вести взглядом слева направо, линия поднимается — это «вверх». ' +
                    'Теперь узнаем, насколько круто.',
            },
        };
    }
    const why = choice === 'flat'
        ? 'Линия не горизонтальна: правый конец отрезка выше левого.'
        : 'Слева направо линия не опускается: правый конец отрезка выше левого.';
    return { step: 1, answer: { correct: false, explanation: `${why} Попробуйте ещё раз.` } };
};

const RULE = `Подъём на 1 за одно деление вправо — «${LANE_TITLE.up}», подъём на 2 — «${LANE_TITLE.steepUp}».`;

export const answerSteepness = (state: TrialStep, choice: Lane): TrialStep => {
    if (state.step !== 2) return state;
    if (choice === correctLane()) {
        return {
            step: 'done',
            answer: {
                correct: true,
                explanation: `Верно: 1 деление вправо — ${TRIAL_RISE} вверх. ${RULE}`,
            },
        };
    }
    return {
        step: 2,
        answer: {
            correct: false,
            explanation: `Здесь за 1 деление вправо линия поднимается на ${TRIAL_RISE}, а не на 1. ${RULE} Попробуйте ещё раз.`,
        },
    };
};
