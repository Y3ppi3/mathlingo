// src/components/learning/AssignmentNotice.tsx
//
// Плашка «этап засчитан / задание выполнено» для игр с уровнями, открытых
// из назначения (?assignment=…). Самостоятельная игра плашку не показывает:
// она назначение не закрывает, и обещать обратное было бы неправдой.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ASSIGNMENT_RESULT_EVENT, assignmentContext, type AssignmentResultDetail } from '../../games/learningContext';

const AssignmentNotice = () => {
    const { t } = useTranslation('learning');
    const [result, setResult] = useState<AssignmentResultDetail | null>(null);
    const active = assignmentContext() !== null;

    useEffect(() => {
        if (!active) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const onResult = (e: Event) => {
            setResult((e as CustomEvent<AssignmentResultDetail>).detail);
            clearTimeout(timer);
            timer = setTimeout(() => setResult(null), 6000);
        };
        window.addEventListener(ASSIGNMENT_RESULT_EVENT, onResult);
        return () => { window.removeEventListener(ASSIGNMENT_RESULT_EVENT, onResult); clearTimeout(timer); };
    }, [active]);

    if (!active || !result) return null;
    const text = result.recorded
        ? t(result.completed ? 'game.assignment.completed' : 'game.assignment.recorded')
        : t(`game.assignment.reason.${result.reason ?? 'other'}` as 'game.assignment.reason.other', { defaultValue: t('game.assignment.reason.other') });
    return (
        <div role="status" data-assignment-result={result.recorded ? (result.completed ? 'completed' : 'recorded') : result.reason}
             className="fixed bottom-4 left-1/2 z-[150] w-[min(92vw,26rem)] -translate-x-1/2 rounded-2xl border-2 border-indigo-200 dark:border-indigo-500/40 bg-white dark:bg-gray-800 px-4 py-3 text-center text-sm font-bold text-indigo-800 dark:text-indigo-200 shadow-xl">
            {text}
        </div>
    );
};

export default AssignmentNotice;
