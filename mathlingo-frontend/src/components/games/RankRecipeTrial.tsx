// src/components/games/RankRecipeTrial.tsx
//
// Пробный раунд «Рецепта ранга» перед обычным уровнем: в котле (1, 0), на
// выбор (2, 0) и (0, 1). Проверка — движок игры (games/rankRecipe/trial.ts),
// вид — те же полоски вкуса и шкала полноты. Координаты показаны всегда.
//
// Ничего не сообщает наружу, кроме «пример закончен / пропущен»: ни звёзд,
// ни прогресса, ни телеметрии — пробный раунд не должен на них влиять.
import { useState } from 'react';
import { axesFor } from '../../games/rankRecipe/flavors';
import {
    TRIAL_OPTIONS, createTrial, pickTrial, vectorText,
} from '../../games/rankRecipe/trial';
import { FlavorProfile, RankMeter } from './rankRecipeParts';

interface RankRecipeTrialProps {
    /** Пример решён — «К обычному рецепту». */
    onDone: () => void;
    /** «Пропустить пример». */
    onSkip: () => void;
}

const AXES = axesFor(2);
const SCALE = 2;

const RankRecipeTrial = ({ onDone, onSkip }: RankRecipeTrialProps) => {
    const [trial, setTrial] = useState(createTrial);
    const { cauldron, answer, solved } = trial;

    return (
        <div className="card-soft p-5 sm:p-6" data-testid="rank-trial">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-brand">Пробный раунд</div>
                    <h2 className="text-xl font-extrabold text-gray-900 dark:text-white">Что даст новую суть?</h2>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                        Пример перед рецептом: на звёзды и прогресс не влияет.
                    </p>
                </div>
                {!solved && (
                    <button
                        type="button"
                        onClick={onSkip}
                        data-testid="rank-trial-skip"
                        className="text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand transition-colors"
                    >
                        Пропустить пример
                    </button>
                )}
            </div>

            <div className="mt-4">
                <RankMeter rank={cauldron.rank} dimension={cauldron.dimension} />
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,14rem)_1fr]">
                {/* — Котёл: (1, 0) уже лежит — */}
                <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        В котле
                    </div>
                    <ul className="mt-2 space-y-2" data-testid="rank-trial-cauldron">
                        {cauldron.added.map((ing) => (
                            <li key={ing.id} className="rounded-2xl border-2 border-feather bg-feather/10 p-3">
                                <div className="flex items-center gap-2">
                                    <span className="text-lg">{ing.emoji}</span>
                                    <span className="font-bold text-gray-900 dark:text-white">{ing.name}</span>
                                    <span className="ml-auto font-mono text-sm font-bold tabular-nums text-gray-700 dark:text-gray-200">
                                        {vectorText(ing.vector)}
                                    </span>
                                </div>
                                <div className="mt-2">
                                    <FlavorProfile vector={ing.vector} axes={AXES} scale={SCALE} showNumbers={false} compact />
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>

                {/* — Выбор — */}
                <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Выберите один ингредиент
                    </div>
                    <div className="mt-2 grid gap-3 grid-cols-1 min-[420px]:grid-cols-2">
                        {TRIAL_OPTIONS.map((ing) => {
                            const chosen = answer?.ingredientId === ing.id;
                            const inCauldron = cauldron.added.some((a) => a.id === ing.id);
                            return (
                                <button
                                    key={ing.id}
                                    type="button"
                                    disabled={solved}
                                    onClick={() => setTrial((t) => pickTrial(t, ing))}
                                    data-testid={`rank-trial-option-${ing.vector.join('-')}`}
                                    aria-pressed={chosen}
                                    className={`rounded-2xl border-2 p-3 text-left transition-all ${
                                        inCauldron
                                            ? 'border-feather bg-feather/10 cursor-default'
                                            : chosen && !answer?.correct
                                                ? 'border-fox bg-fox/10'
                                                : solved
                                                    ? 'border-gray-200 dark:border-gray-700 opacity-60 cursor-default'
                                                    : 'border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 hover:border-brand hover:bg-brand/5'
                                    }`}
                                >
                                    <div className="flex items-center gap-2">
                                        <span className="text-lg">{ing.emoji}</span>
                                        <span className="font-bold text-gray-900 dark:text-white">{ing.name}</span>
                                        <span className="ml-auto font-mono text-sm font-bold tabular-nums text-gray-700 dark:text-gray-200">
                                            {vectorText(ing.vector)}
                                        </span>
                                    </div>
                                    <div className="mt-2">
                                        <FlavorProfile vector={ing.vector} axes={AXES} scale={SCALE} showNumbers={false} compact />
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>

            {answer && (
                <div
                    role="status"
                    data-testid="rank-trial-feedback"
                    data-correct={answer.correct}
                    className={`mt-4 rounded-2xl border-2 p-4 text-sm ${
                        answer.correct
                            ? 'border-feather bg-feather/10 text-gray-800 dark:text-gray-100'
                            : 'border-fox bg-fox/10 text-gray-800 dark:text-gray-100'
                    }`}
                >
                    <b>{answer.correct ? 'Верно! ' : 'Не совсем. '}</b>
                    {answer.explanation}
                </div>
            )}

            {solved && (
                <button
                    type="button"
                    onClick={onDone}
                    data-testid="rank-trial-continue"
                    className="btn-3d mt-5 w-full bg-feather hover:brightness-105 border-feather-shade text-white focus-visible:ring-feather-light"
                >
                    К обычному рецепту
                </button>
            )}
        </div>
    );
};

export default RankRecipeTrial;
