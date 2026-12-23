// src/components/learning/TransferCheck.tsx
//
// Одна задача на новом примере: выбрать ответ и проверить один раз. Подсказок и
// повторной попытки нет; результат никуда не отправляется.
import { useState, type FormEvent } from 'react';
import type { TransferTask } from '../../games/transferTasks';

const TransferCheck = ({ task, onClose }: { task: TransferTask; onClose: () => void }) => {
    const [choice, setChoice] = useState<number | null>(null);
    const [checked, setChecked] = useState(false);
    const right = choice === task.correct;

    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (choice !== null) setChecked(true);
    };

    return (
        <form onSubmit={submit} className="card-soft m-auto w-full max-w-md space-y-3 p-4 sm:p-5" data-testid="transfer-check">
            <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">Новый пример — без подсказки</h2>
            <p className="text-sm text-gray-800 dark:text-gray-100">{task.question}</p>
            <fieldset className="space-y-2" disabled={checked}>
                <legend className="sr-only">Выберите ответ</legend>
                {task.options.map((option, i) => (
                    <label key={option} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border-2 px-3 py-2 text-sm text-gray-900 dark:text-white ${
                        choice === i ? 'border-brand bg-brand/10' : 'border-gray-200 dark:border-gray-700'}`}>
                        <input type="radio" name="transfer" value={i} checked={choice === i} onChange={() => setChoice(i)} />
                        <span>{option}</span>
                    </label>
                ))}
            </fieldset>
            {checked ? (
                <div role="status" data-testid="transfer-verdict" data-correct={right}
                    className={`rounded-2xl px-4 py-3 text-sm ${right
                        ? 'bg-green-50 text-green-800 dark:bg-green-500/10 dark:text-green-300'
                        : 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300'}`}>
                    <p className="font-extrabold">{right ? 'Верно — вы решили новый пример сами.' : 'Неверно.'}</p>
                    <p className="mt-1">{task.reason}</p>
                </div>
            ) : (
                <button type="submit" disabled={choice === null}
                    className="btn-3d min-h-11 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm disabled:opacity-50">
                    Проверить
                </button>
            )}
            <p className="text-xs text-gray-500 dark:text-gray-400">
                Это задание не записывается в прогресс и не меняет очки за игру.
            </p>
            <button type="button" onClick={onClose}
                className="btn-3d min-h-11 w-full bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-sm text-gray-700 dark:text-gray-100">
                {checked ? 'Готово' : 'Пропустить'}
            </button>
        </form>
    );
};

export default TransferCheck;
