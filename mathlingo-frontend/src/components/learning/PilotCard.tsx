// src/components/learning/PilotCard.tsx
//
// Учебный пилот на дашборде (флаг adaptive_learning). При выключенном
// флаге не рисуется и ничего не запрашивает. Порядок шагов фиксированный;
// назначение преподавателя показывается выше пилота.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getPilot, type PilotOverview, type PilotSkill, type PilotSkillMeta, type PilotStep } from '../../api/studentApi';
import { useFeatures } from '../../features/flags/FeaturesContext';

const STEPS: PilotStep[] = ['diagnostic', 'practice', 'recheck'];

function Step({ skill, step, secondary }: { skill: PilotSkill; step: PilotStep; secondary: boolean }) {
    const { t } = useTranslation('learning');
    const state = skill[step];
    const current = skill.next === step;
    const started = step !== 'diagnostic' && skill[step].answered_task_ids.length > 0;
    const score = step === 'diagnostic' ? null : skill[step].correct;

    return (
        <li className="flex min-h-[2.75rem] items-center justify-between gap-3" data-step={step}
            data-step-state={state.done ? 'done' : current ? 'current' : 'locked'}>
            <span className={`text-sm font-bold ${state.done || current ? 'text-gray-900 dark:text-white' : 'text-gray-400 dark:text-gray-500'}`}>
                {t(`pilot.step.${step}`)}
            </span>
            {state.done ? (
                <span className="text-right text-xs font-bold text-feather-shade dark:text-feather">
                    ✓ {score === null ? t('pilot.done') : t('pilot.score', { correct: score, total: state.total })}
                </span>
            ) : current ? (
                <Link
                    to={`/subject/${skill.subject_id}/skill/${skill.skill_id}/${step}`}
                    className={`btn-3d px-3 py-1.5 text-sm ${secondary
                        ? 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200'
                        : 'bg-brand text-white'}`}
                >
                    {started ? t('pilot.continue') : t('pilot.start')}
                </Link>
            ) : (
                <span className="text-right text-xs text-gray-400 dark:text-gray-500">{t('pilot.locked')}</span>
            )}
        </li>
    );
}

/** Игра с той же механикой, что и исследование в практике. Название — как в каталоге игр. */
const GAME = {
    limits: { to: '/games/limits-approach', title: 'Приближение' },
    series: { to: '/games/series-filling', title: 'Наполнение' },
};

/** Что нужно знать, критерий, игра и раздел курса — свёрнуто, чтобы не отодвигать шаги. */
function About({ meta, total }: { meta: PilotSkillMeta; total: number }) {
    const { t } = useTranslation('learning');
    return (
        <details className="mt-2 text-sm text-gray-600 dark:text-gray-300" data-testid="pilot-about">
            <summary className="flex min-h-11 cursor-pointer items-center font-bold">{t('pilot.about', { minutes: meta.minutes })}</summary>
            <dl className="space-y-2 break-words">
                {meta.prerequisites.length > 0 && (
                    <div><dt className="font-bold">{t('pilot.prerequisites')}</dt><dd>{meta.prerequisites.join('; ')}</dd></div>
                )}
                <div><dt className="font-bold">{t('pilot.criterion')}</dt><dd>{meta.criterion ?? t('pilot.criterionCount', { n: meta.min_correct, total })}</dd></div>
                {meta.explorer && (
                    <div>
                        <dt className="font-bold">{t('pilot.game')}</dt>
                        <dd>
                            <Link to={GAME[meta.explorer].to} className="flex w-fit min-h-11 items-center font-bold text-indigo-600 dark:text-indigo-400 hover:underline">
                                {GAME[meta.explorer].title}
                            </Link>
                        </dd>
                    </div>
                )}
                {meta.course && (
                    <div>
                        <dt className="font-bold">{t('pilot.course')}</dt>
                        <dd>
                            {meta.course.title}. {meta.course.section}.
                            <a href={meta.course.url} target="_blank" rel="noopener noreferrer" className="flex w-fit min-h-11 items-center font-bold text-indigo-600 dark:text-indigo-400 hover:underline">
                                {t('pilot.openSource')}
                            </a>
                        </dd>
                    </div>
                )}
            </dl>
        </details>
    );
}

/** Итог проверки; пока она не сдана — ссылка на текущий шаг пересдачи. */
function Outcome({ skill }: { skill: PilotSkill }) {
    const { t } = useTranslation('learning');
    const passed = skill.recheck.passed === true || skill.retry?.recheck.passed === true;
    const step = skill.retry?.practice.done ? 'recheck' : 'practice';
    return (
        <div className="mt-2">
            <p data-testid="pilot-transfer" data-passed={passed}
                className={`text-sm font-bold ${passed ? 'text-feather-shade dark:text-feather' : 'text-gray-600 dark:text-gray-300'}`}>
                {t(!passed ? 'pilot.notPassed' : skill.recheck.passed ? 'pilot.passed' : 'pilot.passedRetry')}
            </p>
            {!passed && skill.retry && (
                <Link to={`/subject/${skill.subject_id}/skill/${skill.skill_id}/${step}?retry=1`} data-testid="pilot-retry"
                    className="flex min-h-11 w-fit items-center text-sm font-bold text-indigo-600 dark:text-indigo-400 hover:underline">
                    {t(step === 'practice' ? 'pilot.retryPractice' : 'pilot.retryCheck')}
                </Link>
            )}
        </div>
    );
}

/** Начатые темы и по одной следующей в каждом разделе; остальные — по кнопке. */
function inFocus(skills: PilotSkill[]): PilotSkill[] {
    const offered = new Set<number>();
    return skills.filter((skill) => {
        if (skill.diagnostic.done) return true;
        if (offered.has(skill.subject_id)) return false;
        offered.add(skill.subject_id);
        return true;
    });
}

const PilotCard = () => {
    const { t } = useTranslation('learning');
    const { isOn } = useFeatures();
    const enabled = isOn('adaptive_learning');
    const [data, setData] = useState<PilotOverview | null>(null);
    const [failed, setFailed] = useState(false);
    const [all, setAll] = useState(false);

    useEffect(() => {
        if (!enabled) return;
        let alive = true;
        getPilot()
            .then((value) => { if (alive) { setData(value); setFailed(false); } })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [enabled]);

    if (!enabled) return null;
    if (failed) return <p role="status" className="mb-8 text-sm text-gray-500 dark:text-gray-400">{t('pilot.loadError')}</p>;
    if (!data || data.skills.length === 0) return null;

    const focused = inFocus(data.skills);

    return (
        <section className="mb-10" aria-labelledby="pilot-title" data-testid="pilot-card">
            <h2 id="pilot-title" className="mb-1 text-sm font-extrabold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                {t('pilot.title')}
            </h2>
            <p className="mb-3 text-sm text-gray-500 dark:text-gray-400">{t('pilot.subtitle')}</p>
            {data.assignment && (
                <p className="mb-3 rounded-2xl border-2 border-indigo-200 dark:border-indigo-500/40 px-4 py-3 text-sm text-gray-700 dark:text-gray-200" data-testid="pilot-assignment">
                    {t('pilot.teacherFirst', { title: data.assignment.title })}{' '}
                    <Link to="/games" className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline">{t('pilot.openAssignment')}</Link>
                </p>
            )}
            <div className="grid gap-3 md:grid-cols-2">
                {(all ? data.skills : focused).map((skill) => (
                    <article key={skill.skill_id} className="card-soft p-4" data-skill={skill.code}>
                        <p className="text-xs font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">{skill.subject_name}</p>
                        <h3 className="mb-2 font-extrabold text-gray-900 dark:text-white">{skill.name}</h3>
                        <ol className="space-y-1">
                            {STEPS.map((step) => <Step key={step} skill={skill} step={step} secondary={data.assignment !== null} />)}
                        </ol>
                        {skill.recheck.passed != null && <Outcome skill={skill} />}
                        {skill.meta && <About meta={skill.meta} total={skill.recheck.total} />}
                    </article>
                ))}
            </div>
            {focused.length < data.skills.length && (
                <button type="button" onClick={() => setAll(!all)} data-testid="pilot-show-all"
                    className="mt-3 flex min-h-11 items-center font-bold text-indigo-600 dark:text-indigo-400 hover:underline">
                    {all ? t('pilot.showLess') : t('pilot.showAll', { n: data.skills.length })}
                </button>
            )}
        </section>
    );
};

export default PilotCard;
