// src/components/games/BrakeLineTrial.tsx
//
// Пробный пример перед «Одной шпилькой»: два соседних участка (уч. 3 и уч. 4)
// с пределами 6 и 3 при тормозе −2 за участок. Те же карточки ▲▼ и тот же
// список нарушений, что в игре; проверка — planProblems (games/brakeLine/trial.ts).
// Наружу — только «пример закончен / пропущен»: ни счёта, ни звёзд, ни
// прогресса, ни телеметрии.
import { useState } from 'react';
import {
    TRIAL_FIRST, TRIAL_RULES, createTrialPlan, nudgeTrial, trialProblems, trialVerdict,
} from '../../games/brakeLine/trial';

interface BrakeLineTrialProps {
    onDone: () => void;
    onSkip: () => void;
}

const BrakeLineTrial = ({ onDone, onSkip }: BrakeLineTrialProps) => {
    const [plan, setPlan] = useState(createTrialPlan);
    const problems = trialProblems(plan);
    const verdict = trialVerdict(plan);
    const problemAt = (segment: number) => problems.find((p) => p.segment === segment);

    return (
        <div className="max-w-3xl mx-auto" data-testid="brake-trial">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-brand">Пробный пример</div>
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Почему тормозят заранее</h2>
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                        Два соседних участка первой трассы. На звёзды, счёт и прогресс не влияет.
                    </p>
                </div>
                {!verdict.clean && (
                    <button type="button" onClick={onSkip} data-testid="brake-trial-skip"
                        className="text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors">
                        Пропустить пример
                    </button>
                )}
            </div>

            <p className="mb-3 text-sm text-gray-700 dark:text-gray-200">
                Машина подъезжает к уч. {TRIAL_FIRST} на скорости {TRIAL_RULES.startSpeed}. На уч. {TRIAL_FIRST + 1} —
                поворот с пределом {TRIAL_RULES.limits[1]}. Тормоз сбрасывает не больше {TRIAL_RULES.brakeDown} за
                участок. Измените скорость на уч. {TRIAL_FIRST} так, чтобы нарушений не осталось.
            </p>

            <div className="flex gap-2">
                {TRIAL_RULES.limits.map((limit, i) => {
                    const segment = TRIAL_FIRST - 1 + i;
                    const problem = problemAt(segment);
                    const editable = i === 0;
                    return (
                        <div
                            key={segment}
                            data-testid={`brake-trial-seg-${segment + 1}`}
                            data-problem={problem ? 'true' : undefined}
                            className={`w-20 shrink-0 rounded-xl border-2 p-1 text-center ${
                                problem ? 'border-cardinal bg-cardinal/10'
                                    : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800'
                            }`}
                        >
                            <div className="text-[11px] text-gray-500 dark:text-gray-400">уч. {segment + 1}</div>
                            {editable ? (
                                <button type="button" aria-label={`Участок ${segment + 1}: быстрее`}
                                    onClick={() => setPlan((p) => nudgeTrial(p, 1))}
                                    className="w-full h-11 rounded text-brand dark:text-brand-light hover:bg-brand/10">▲</button>
                            ) : <div className="h-11" />}
                            <div className="font-mono text-2xl font-bold text-gray-900 dark:text-white leading-none">
                                {plan[i]}
                            </div>
                            {editable ? (
                                <button type="button" aria-label={`Участок ${segment + 1}: медленнее`}
                                    onClick={() => setPlan((p) => nudgeTrial(p, -1))}
                                    className="w-full h-11 rounded text-brand dark:text-brand-light hover:bg-brand/10">▼</button>
                            ) : <div className="h-11 flex items-center justify-center text-[11px] text-gray-400">поворот</div>}
                            <div className={`text-[11px] ${limit < 9 ? 'text-fox font-bold' : 'text-gray-400 dark:text-gray-500'}`}>
                                ≤ {limit}
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Тот же предпросмотр нарушений, что в игре. */}
            {problems.length > 0 && (
                <ul className="mt-3 space-y-1" data-testid="brake-trial-problems">
                    {problems.map((p) => (
                        <li key={`${p.segment}-${p.kind}`} className="text-sm text-cardinal">
                            Участок {p.segment + 1}: {p.message}
                        </li>
                    ))}
                </ul>
            )}

            <div role="status" data-testid="brake-trial-feedback" data-clean={verdict.clean} data-best={verdict.best}
                className={`mt-3 rounded-2xl border-2 p-3 text-sm text-gray-800 dark:text-gray-100 ${
                    verdict.best ? 'border-feather bg-feather/10' : verdict.clean ? 'border-bee bg-bee/10' : 'border-fox bg-fox/10'
                }`}>
                {verdict.explanation}
            </div>

            {verdict.clean && (
                <button type="button" onClick={onDone} data-testid="brake-trial-continue"
                    className="btn-3d mt-4 w-full h-11 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light">
                    К трассе →
                </button>
            )}
        </div>
    );
};

export default BrakeLineTrial;
