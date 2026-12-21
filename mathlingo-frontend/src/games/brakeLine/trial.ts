// src/games/brakeLine/trial.ts
//
// Пробный пример перед «Одной шпилькой»: два соседних участка той же трассы —
// уч. 3 (предел 6) и уч. 4 (поворот, предел 3), тормоз сбрасывает не больше 2
// за участок. Ехать 6 → 3 нельзя: на уч. 3 скорость снижают заранее, до 5.
// Проверка — та же planProblems, что и в игре, на фрагменте из двух участков.
// Отдельно от раунда: ни звёзд, ни прогресса, ни счёта. Без React.
import { getTrackById } from './levels';
import { planProblems, type PlanProblem, type PlanRules } from './track';

export const TRIAL_TRACK_ID = 'bl-1';
const TRACK = getTrackById(TRIAL_TRACK_ID)!;

/** Номер первого участка примера на настоящей трассе (с единицы). */
export const TRIAL_FIRST = 3;

export const TRIAL_RULES: PlanRules = {
    segments: 2,
    limits: TRACK.limits.slice(TRIAL_FIRST - 1, TRIAL_FIRST + 1),
    // Перед уч. 3 машина уже едет на пределе уч. 3: так видно, что сам предел не спасает.
    startSpeed: TRACK.limits[TRIAL_FIRST - 1],
    accelUp: TRACK.accelUp,
    brakeDown: TRACK.brakeDown,
};

/** Уч. 4 — поворот: его скорость в примере закреплена на пределе. */
export const createTrialPlan = (): number[] => [...TRIAL_RULES.limits];

/** Лучшая скорость на уч. 3: наибольшая, с которой тормоз ещё успевает к повороту. */
export const BEST_BEFORE_TURN = Math.min(TRIAL_RULES.limits[0], TRIAL_RULES.limits[1] + TRIAL_RULES.brakeDown);

export const nudgeTrial = (plan: number[], delta: number): number[] =>
    [Math.min(9, Math.max(1, plan[0] + delta)), plan[1]];

/** Нарушения — с номерами участков настоящей трассы. */
export const trialProblems = (plan: number[]): PlanProblem[] =>
    planProblems(TRIAL_RULES, plan).map((p) => ({ ...p, segment: p.segment + TRIAL_FIRST - 1 }));

export interface TrialVerdict {
    clean: boolean;
    best: boolean;
    explanation: string;
}

export const trialVerdict = (plan: number[]): TrialVerdict => {
    const [v, turn] = plan;
    const [limit] = TRIAL_RULES.limits;
    const brake = TRIAL_RULES.brakeDown;
    const problems = trialProblems(plan);
    const first = TRIAL_FIRST;
    if (problems.length) {
        const p = problems[0];
        const start = TRIAL_RULES.startSpeed;
        const lowest = start - brake;                          // ниже за один участок не сбросить
        let why: string;
        if (p.segment === first - 1 && p.kind === 'limit') {
            why = `На уч. ${first} предел ${limit}: быстрее нельзя.`;
        } else if (p.segment === first - 1) {
            // Пересолили: уже на уч. ${first} тормоз не успевает (6 → 3, 6 → 1).
            why = `Тормоз сбрасывает не больше ${brake} за участок, а ${start} − ${v} = ${start - v}: `
                + `так резко не затормозить уже на уч. ${first}. Поднимите скорость на уч. ${first} — `
                + `до ${lowest}${lowest < BEST_BEFORE_TURN ? ` или ${BEST_BEFORE_TURN}` : ''}.`;
        } else {
            why = `Тормоз сбрасывает не больше ${brake} за участок, а ${v} − ${turn} = ${v - turn}. `
                + `Число на уч. ${first} решает, успеете ли вы к повороту на уч. ${first + 1}: снизьте его.`;
        }
        // Само нарушение уже в списке над этим блоком — здесь только «почему».
        return { clean: false, best: false, explanation: why };
    }
    if (v === BEST_BEFORE_TURN) {
        return {
            clean: true, best: true,
            explanation: `Нарушений нет. С ${TRIAL_RULES.startSpeed} до ${turn} — это ${TRIAL_RULES.startSpeed - turn}, `
                + `за один участок не сбросить (тормоз — не больше ${brake}). Поэтому скорость снижают заранее, на уч. ${first}: `
                + `${TRIAL_RULES.startSpeed} → ${v} (−${TRIAL_RULES.startSpeed - v}), затем ${v} → ${turn} (−${v - turn}). `
                + `Изменилось одно число — на уч. ${first}, а нарушение пропало на уч. ${first + 1}.`,
        };
    }
    return {
        clean: true, best: false,
        explanation: `Нарушений нет, но ${v} — медленнее, чем нужно: уже с ${BEST_BEFORE_TURN} тормоз успевает `
            + `(${BEST_BEFORE_TURN} − ${brake} = ${turn}). Считается сумма скоростей — лишнее торможение стоит очков. `
            + `Попробуйте ▲.`,
    };
};
