// src/components/tutor/TutorApplicationStatus.tsx
// Состояние заявки на репетиторство в кабинете.
//
// Смысл блока — чтобы человек в любой момент понимал три вещи: где его заявка
// сейчас, что мешает её отправить и что делать дальше. Раньше профиль
// публиковался молча при сохранении, и никакого состояния не было вовсе.
//
// Тон — спокойный: отказ здесь не приговор, а список правок.
import { Clock, Check, AlertCircle, FileText } from 'lucide-react';
import type { TutorApplicationCheck, TutorModerationStatus } from '../../api/tutorsApi';

interface Props {
    status: TutorModerationStatus | null;   // null — профиля ещё нет
    reviewNote?: string | null;
    check: TutorApplicationCheck | null;
    onApply: () => void;
    applying: boolean;
}

const shell = 'rounded-2xl border-2 p-5 mb-6';

const TutorApplicationStatus = ({ status, reviewNote, check, onApply, applying }: Props) => {
    // На рассмотрении — единственное состояние, где от человека ничего не ждут.
    if (status === 'pending') {
        return (
            <div className={`${shell} border-bee/40 bg-bee/5`}>
                <div className="flex items-center gap-2 font-extrabold text-gray-900 dark:text-white">
                    <Clock className="w-5 h-5 text-bee-shade dark:text-bee" />
                    Заявка на рассмотрении
                </div>
                <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">
                    Мы читаем профиль и скоро ответим. Пока заявка на рассмотрении, профиль
                    не редактируется — чтобы вы и мы видели один и тот же текст.
                </p>
            </div>
        );
    }

    if (status === 'approved') {
        return (
            <div className={`${shell} border-feather/40 bg-feather/5`}>
                <div className="flex items-center gap-2 font-extrabold text-gray-900 dark:text-white">
                    <Check className="w-5 h-5 text-feather-shade dark:text-feather" />
                    Профиль принят
                </div>
                <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">
                    Вы в каталоге репетиторов. Профиль можно править в любой момент, заново
                    подавать заявку не нужно.
                </p>
                {reviewNote && (
                    <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                        Комментарий: {reviewNote}
                    </p>
                )}
            </div>
        );
    }

    const gaps = check?.missing ?? [];
    const canApply = Boolean(check?.can_apply);

    return (
        <div className={`${shell} ${status === 'rejected' ? 'border-cardinal/40 bg-cardinal/5' : 'border-gray-200 dark:border-gray-700'}`}>
            <div className="flex items-center gap-2 font-extrabold text-gray-900 dark:text-white">
                {status === 'rejected'
                    ? <AlertCircle className="w-5 h-5 text-cardinal" />
                    : <FileText className="w-5 h-5 text-gray-400 dark:text-gray-500" />}
                {status === 'rejected' ? 'Заявка отклонена' : 'Черновик профиля'}
            </div>

            {status === 'rejected' ? (
                <>
                    <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">
                        {reviewNote || 'Причина не указана.'}
                    </p>
                    <p className="mt-1.5 text-sm text-gray-500 dark:text-gray-400">
                        Поправьте профиль и отправьте заявку снова — это обычный рабочий шаг.
                    </p>
                </>
            ) : (
                <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">
                    Профиль виден только вам. Чтобы попасть в каталог, отправьте заявку —
                    мы прочитаем её и ответим.
                </p>
            )}

            {gaps.length > 0 && (
                <ul className="mt-3 space-y-1">
                    {gaps.map((gap) => (
                        <li key={gap} className="flex items-start gap-2 text-sm text-gray-500 dark:text-gray-400">
                            <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-gray-300 dark:bg-gray-600 flex-shrink-0" />
                            {gap}
                        </li>
                    ))}
                </ul>
            )}

            <button
                type="button"
                onClick={onApply}
                disabled={!canApply || applying}
                className="btn-3d mt-4 bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-5 py-2.5 disabled:opacity-60 focus-visible:ring-brand-light"
            >
                {applying ? 'Отправляю…' : status === 'rejected' ? 'Отправить снова' : 'Отправить заявку'}
            </button>
            {!canApply && gaps.length > 0 && (
                <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
                    Сохраните профиль после правок — список обновится.
                </p>
            )}
        </div>
    );
};

export default TutorApplicationStatus;
