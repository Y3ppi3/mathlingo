// src/components/games/PracticeFeedback.tsx
//
// Общая обратная связь тренировочных игр с выбором варианта: подсказка после
// первой ошибки, итог после ответа (политика — src/games/practiceAttempt.ts).
// Чубзик здесь — короткая реакция рядом с текстом (подбадривает, хвалит,
// разбирает), не перекрывает поле игры; анимации учитывают настройку аккаунта.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import Chubzik from '../mascot/Chubzik';
import MathExpr from './MathExpr';
import { explanationFor, FULL_POINTS, HINT_POINTS, hintFor, type AttemptState } from '../../games/practiceAttempt';

interface Props {
    attempt: AttemptState;
    /** Подсказки задачи: первая — после ошибки, последняя — в разборе. */
    hints?: string[];
    /** Какая игра: от этого зависит общая подсказка, если у задачи своих нет. */
    kind: 'limits' | 'series' | 'slope';
    correctAnswer: string;
}

const PracticeFeedback = ({ attempt, hints, kind, correctAnswer }: Props) => {
    const { t } = useTranslation('learning');
    if (attempt.phase === 'answering') return null;
    let emotion: 'encouraging' | 'celebrating' | 'happy' | 'thinking' = 'encouraging';
    let motion: 'nod' | 'celebrate' | 'think' = 'nod';
    let title: ReactNode = t('practice.hintTitle');
    let body: string | null = hintFor(hints, t(`practice.fallback.${kind}`));
    let tone = 'border-fox/40 bg-fox/10';
    if (attempt.outcome === 'first_try') {
        emotion = 'celebrating'; motion = 'celebrate'; title = t('practice.firstTry', { points: FULL_POINTS }); body = null; tone = 'border-feather/40 bg-feather/10';
    } else if (attempt.outcome === 'after_hint') {
        emotion = 'happy'; title = t('practice.afterHint', { points: HINT_POINTS }); body = null; tone = 'border-feather/40 bg-feather/10';
    } else if (attempt.outcome === 'revealed') {
        emotion = 'thinking'; motion = 'think'; body = explanationFor(hints); tone = 'border-brand/40 bg-brand/5';
        // В «Наклоне» ответ — функция: пишем её математически, а не строкой из контента.
        const [before, after] = t('practice.revealed', { answer: '\u0000' }).split('\u0000');
        title = kind === 'slope'
            ? <>{before}<MathExpr expr={correctAnswer} lhs="y" />{after}</>
            : t('practice.revealed', { answer: correctAnswer });
    }
    return (
        <div role="status" aria-live="polite" data-practice-feedback={attempt.outcome ?? 'hint'}
             className={`mx-4 mb-2 flex items-start gap-3 rounded-2xl border-2 px-3 py-2 ${tone}`}>
            <Chubzik size={44} decorative emotion={emotion} motion={motion} className="flex-shrink-0" />
            <div className="min-w-0 text-sm">
                <p className="font-bold text-gray-900 dark:text-white">{title}</p>
                {body && <p className="text-gray-700 dark:text-slate-300">{body}</p>}
            </div>
        </div>
    );
};

export default PracticeFeedback;
