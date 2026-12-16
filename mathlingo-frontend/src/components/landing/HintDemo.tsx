// src/components/landing/HintDemo.tsx
//
// Интерактивное упражнение на лендинге: «Реши уравнение 3x + 5 = 20».
//
//  • Поле ввода пустое: правильный ответ не показывается заранее.
//  • Проверка — прямо в браузере (checkDemoAnswer); гость не обращается к
//    серверным подсказкам, для них нужна сессия ученика.
//  • Подсказки — заранее написанные тексты из переводов, по одной по
//    запросу; ни в одной нет чисел из ответа (тест проверяет это для всех
//    языков).
//  • Чубзик — тот же персонаж, что прилетел из hero: якорь «demo» сообщает
//    слою путешествия сцену (думает, подсказывает, радуется, подбадривает).
//    Реакция на действие короткая и возвращается к спокойной позе.
//  • Текст подсказок и отзывов — в aria-live внутри секции, а не в Чубзике.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Lightbulb, RotateCcw } from 'lucide-react';
import Chubzik from '../mascot/Chubzik';
import { MascotAnchor } from '../../features/mascot/journey/MascotJourney';
import type { MascotScene } from '../../features/mascot/journey/sceneRegistry';
import { reactionMs } from '../../features/mascot/journey/useMascotAnimationController';
import { DEMO_HINTS, checkDemoAnswer } from './demoAnswer';

type Feedback = 'empty' | 'invalid' | 'wrong' | 'right' | null;

const CALM: MascotScene = { emotion: 'curious', motion: 'read', activity: 'book' };
const TYPING: MascotScene = { emotion: 'focused', motion: 'think' };
const SOLVED: MascotScene = { emotion: 'proud', motion: 'idle' };

export default function HintDemo() {
    const { t } = useTranslation('landing');
    const inputId = useId();
    const [answer, setAnswer] = useState('');
    const [feedback, setFeedback] = useState<Feedback>(null);
    const [hints, setHints] = useState(0);
    const [reaction, setReaction] = useState<MascotScene | null>(null);
    const timer = useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    // Длительность по умолчанию — целое число циклов движения: реакция
    // заканчивается в позе покоя, без щелчка посреди прыжка или кивка.
    const react = (scene: MascotScene, ms = reactionMs(scene), then?: MascotScene) => {
        window.clearTimeout(timer.current);
        setReaction(scene);
        timer.current = window.setTimeout(() => (then ? react(then) : setReaction(null)), ms);
    };

    const solved = feedback === 'right';
    const base = solved ? SOLVED : answer ? TYPING : CALM;
    const scene = reaction ?? base;

    const onSubmit = (e: FormEvent) => {
        e.preventDefault();
        const result = checkDemoAnswer(answer);
        setFeedback(result);
        if (result === 'right') react({ emotion: 'celebrating', motion: 'celebrate' });
        else if (result === 'wrong') react({ emotion: 'encouraging', motion: 'nod' });
        else react({ emotion: 'questioning', motion: 'think' });
    };

    const onHint = () => {
        if (hints >= DEMO_HINTS) return;
        setHints((n) => n + 1);
        // Подсказка появляется сразу; Чубзик тем временем на миг задумывается
        // (взгляд вверх, лапка к подбородку) и «показывает» идею.
        react({ emotion: 'thinking', motion: 'idle' }, 450, { emotion: 'inspired', motion: 'point', activity: 'lightbulb' });
    };

    const onReset = () => {
        window.clearTimeout(timer.current);
        setAnswer(''); setFeedback(null); setHints(0); setReaction(null);
    };

    const border = feedback === 'right' ? 'border-feather' : feedback === 'wrong' || feedback === 'invalid' ? 'border-bee' : 'border-gray-200 dark:border-gray-700';

    return (
        <section className="relative z-10 max-w-5xl mx-auto px-6 sm:px-8 py-20" aria-labelledby="demo-title" id="demo">
            <h2 id="demo-title" className="text-3xl font-extrabold text-center text-gray-900 dark:text-white mb-3">{t('demo.title')}</h2>
            <p className="text-gray-600 dark:text-slate-300 text-center mb-10 max-w-2xl mx-auto">{t('demo.subtitle')}</p>

            <div className="grid gap-6 md:grid-cols-[1fr_auto] items-center card-soft p-5 sm:p-8" data-testid="hint-demo">
                <div className="min-w-0">
                    <p className="text-lg font-bold text-gray-900 dark:text-white">{t('demo.task')}</p>
                    <form className="mt-4 flex flex-col sm:flex-row gap-3" onSubmit={onSubmit} noValidate>
                        <label htmlFor={inputId} className="sr-only">{t('demo.inputLabel')}</label>
                        <div className={`flex-1 flex items-center gap-2 h-11 px-4 rounded-2xl border-2 bg-white dark:bg-gray-800 transition-colors ${border}`}>
                            <span className="font-mono text-gray-500 dark:text-gray-400" aria-hidden="true">x =</span>
                            <input
                                id={inputId}
                                value={answer}
                                onChange={(e) => { setAnswer(e.target.value); if (feedback && feedback !== 'right') setFeedback(null); }}
                                placeholder={t('demo.placeholder')}
                                inputMode="decimal"
                                autoComplete="off"
                                maxLength={24}
                                readOnly={solved}
                                aria-invalid={feedback === 'wrong' || feedback === 'invalid'}
                                aria-describedby={`${inputId}-feedback`}
                                data-testid="hint-demo-input"
                                className="min-w-0 flex-1 bg-transparent font-mono text-gray-900 dark:text-white outline-none placeholder:text-gray-400"
                            />
                        </div>
                        <button type="submit" disabled={solved} data-testid="hint-demo-check"
                            className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-5 py-2.5 disabled:opacity-60">
                            {t('demo.check')}
                        </button>
                    </form>

                    <div id={`${inputId}-feedback`} aria-live="polite" className="mt-4 space-y-2" data-testid="hint-demo-feedback">
                        {feedback && (
                            <p className={`rounded-2xl border-2 px-4 py-3 text-sm font-semibold ${
                                feedback === 'right'
                                    ? 'border-feather/30 bg-feather/10 text-feather-shade dark:text-feather'
                                    : 'border-bee/40 bg-bee/10 text-gray-800 dark:text-gray-100'
                            }`} data-feedback={feedback}>
                                {t(`demo.feedback.${feedback}`)}
                            </p>
                        )}
                        {hints > 0 && (
                            <ol className="space-y-2" data-testid="hint-demo-hints">
                                {Array.from({ length: hints }, (_, i) => (
                                    <li key={i} className="rounded-2xl border-2 border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-900 px-4 py-3 text-sm text-gray-800 dark:text-gray-100">
                                        <span className="block text-xs font-bold text-brand dark:text-brand-light mb-0.5">
                                            {t('demo.hintProgress', { n: i + 1, total: DEMO_HINTS })}
                                        </span>
                                        <span data-hint-text>{t(`demo.hints.${String(i + 1) as "1" | "2" | "3"}`)}</span>
                                    </li>
                                ))}
                            </ol>
                        )}
                        {hints >= DEMO_HINTS && !solved && (
                            <p className="text-xs text-gray-500 dark:text-gray-400">{t('demo.noMoreHints')}</p>
                        )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap gap-2">
                            {!solved && (
                                <button type="button" onClick={onHint} disabled={hints >= DEMO_HINTS} data-testid="hint-demo-hint"
                                    className="inline-flex items-center gap-1.5 rounded-xl border-2 border-gray-200 dark:border-slate-700 px-3 py-1.5 text-sm font-bold text-gray-700 dark:text-slate-200 hover:border-brand/40 disabled:opacity-50">
                                    <Lightbulb className="h-4 w-4" aria-hidden="true" /> {t('demo.hintButton')}
                                </button>
                            )}
                            {(feedback || hints > 0 || answer) && (
                                <button type="button" onClick={onReset} data-testid="hint-demo-reset"
                                    className="inline-flex items-center gap-1.5 text-sm font-bold text-brand dark:text-brand-light hover:underline">
                                    <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t('demo.reset')}
                                </button>
                            )}
                        </div>
                        <span className="text-xs text-gray-400 dark:text-gray-500">{t('demo.note')}</span>
                    </div>
                </div>
                <div className="flex justify-center">
                    <MascotAnchor
                        id="demo"
                        className="w-32 h-32 sm:w-36 sm:h-36"
                        scene={scene}
                        arrive={{ emotion: 'curious', motion: 'peek' }}
                        fallback={<Chubzik size={144} decorative emotion={scene.emotion} motion={scene.motion} activity={scene.activity} className="w-full h-full" />}
                    />
                </div>
            </div>
        </section>
    );
}
