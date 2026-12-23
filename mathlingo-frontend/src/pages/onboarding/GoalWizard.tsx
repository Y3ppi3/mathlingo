// Три шага: зачем → что именно → уровень, темп и срок. Каждый ответ уходит в план.
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
    DAILY_MINUTES, LEVELS, MOTIVES, localToday, type CatalogSubject, type Motive, type Profile,
} from '../../api/onboardingApi';
import { CARD, FIELD, PRIMARY, QUIET } from '../teacher/common';

const OPTION = 'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-2 text-left';
const tone = (on: boolean) => (on ? 'border-brand bg-brand/10' : 'border-gray-200 dark:border-slate-600');

function Choice({ type, name, checked, onChange, children }: {
    type: 'radio' | 'checkbox'; name: string; checked: boolean; onChange: () => void; children: ReactNode;
}) {
    return (
        <label className={`${OPTION} ${tone(checked)}`}>
            <input type={type} name={name} checked={checked} onChange={onChange} className="shrink-0" />
            <span className="min-w-0 break-words">{children}</span>
        </label>
    );
}

export default function GoalWizard({ catalog, initial, busy, onSave }: {
    catalog: CatalogSubject[];
    initial: Profile | null;
    busy: boolean;
    onSave: (profile: Profile) => void;
}) {
    const { t } = useTranslation('studentPlatform');
    const [step, setStep] = useState(1);
    // Прошедшую дату не подставляем: с ней нельзя сохранить.
    const [draft, setDraft] = useState<Profile>(() => (initial
        ? { ...initial, deadline: initial.deadline && initial.deadline >= localToday() ? initial.deadline : null }
        : {
            motive: 'exam', subject_id: null, skill_ids: [], result: 'check', level: 'beginner',
            daily_minutes: 20, deadline: null,
        }));
    const [motive, setMotive] = useState<Motive | null>(initial?.motive ?? null);
    const patch = (change: Partial<Profile>) => setDraft((d) => ({ ...d, ...change }));
    const empty = catalog.length === 0;

    const pickMotive = (next: Motive) => {
        setMotive(next);
        // Выбор тем от прежней цели не переносится: у каждой цели он свой.
        if (next !== draft.motive) patch({ motive: next, subject_id: null, skill_ids: [] });
        setStep(2);
    };

    const goalReady = empty || motive === 'gaps'
        || ((motive === 'semester' || motive === 'interest') && draft.subject_id !== null)
        || (motive === 'exam' && draft.skill_ids.length > 0)
        || (motive === 'topic' && draft.skill_ids.length === 1 && draft.result !== null);
    const deadlineOk = draft.deadline ? draft.deadline >= localToday() : motive !== 'exam';

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (!motive || !deadlineOk) return;
        onSave({
            ...draft, motive,
            result: motive === 'topic' ? draft.result ?? 'check' : null,
            deadline: motive === 'interest' ? null : draft.deadline,
        });
    };

    const toggle = (id: number) => patch({
        skill_ids: draft.skill_ids.includes(id) ? draft.skill_ids.filter((x) => x !== id) : [...draft.skill_ids, id],
    });

    return (
        <div className="space-y-4" data-testid="goal-wizard" data-step={step}>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('onboarding.step', { n: step })}</p>

            {step === 1 && (
                <section className="space-y-2">
                    <h2 className="text-lg font-extrabold">{t('onboarding.why')}</h2>
                    {MOTIVES.map((m) => (
                        <button key={m} type="button" data-motive={m} onClick={() => pickMotive(m)} className={`${OPTION} ${tone(motive === m)} flex-col !items-start !gap-0`}>
                            <span className="font-bold">{t(`onboarding.motive.${m}`)}</span>
                            <span className="text-sm text-gray-500 dark:text-gray-400">{t(`onboarding.motiveHint.${m}`)}</span>
                        </button>
                    ))}
                </section>
            )}

            {step === 2 && motive && (
                <section className="space-y-3">
                    <h2 className="text-lg font-extrabold">{t(`onboarding.goal.${motive}`)}</h2>
                    {empty && <p className={CARD} data-testid="no-content">{t('onboarding.noContent')}</p>}
                    {!empty && (motive === 'exam' || motive === 'topic') && catalog.map((subject) => (
                        <fieldset key={subject.subject_id} className="space-y-2">
                            <legend className="font-bold">{subject.name}</legend>
                            {subject.skills.map((s) => (
                                <Choice key={s.skill_id} type={motive === 'exam' ? 'checkbox' : 'radio'} name="skill"
                                    checked={draft.skill_ids.includes(s.skill_id)}
                                    onChange={() => (motive === 'exam' ? toggle(s.skill_id) : patch({ skill_ids: [s.skill_id] }))}>
                                    {s.name}
                                </Choice>
                            ))}
                        </fieldset>
                    ))}
                    {!empty && motive === 'topic' && (
                        <fieldset className="space-y-2">
                            <legend className="font-bold">{t('onboarding.result')}</legend>
                            {(['practice', 'check'] as const).map((r) => (
                                <Choice key={r} type="radio" name="result" checked={draft.result === r} onChange={() => patch({ result: r })}>
                                    {t(`onboarding.results.${r}`)}
                                </Choice>
                            ))}
                        </fieldset>
                    )}
                    {!empty && (motive === 'semester' || motive === 'interest' || motive === 'gaps') && (
                        <fieldset className="space-y-2">
                            <legend className="sr-only">{t(`onboarding.goal.${motive}`)}</legend>
                            {motive === 'gaps' && (
                                <Choice type="radio" name="subject" checked={draft.subject_id === null} onChange={() => patch({ subject_id: null })}>
                                    {t('onboarding.allSubjects')}
                                </Choice>
                            )}
                            {catalog.map((subject) => (
                                <Choice key={subject.subject_id} type="radio" name="subject" checked={draft.subject_id === subject.subject_id}
                                    onChange={() => patch({ subject_id: subject.subject_id })}>
                                    {subject.name}
                                </Choice>
                            ))}
                        </fieldset>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className={QUIET} onClick={() => setStep(1)}>{t('onboarding.back')}</button>
                        <button type="button" className={PRIMARY} disabled={!goalReady} onClick={() => setStep(3)}>{t('onboarding.next')}</button>
                    </div>
                </section>
            )}

            {step === 3 && motive && (
                <form onSubmit={submit} className="space-y-4">
                    <fieldset className="space-y-2">
                        <legend className="text-lg font-extrabold">{t('onboarding.level')}</legend>
                        {LEVELS.map((level) => (
                            <Choice key={level} type="radio" name="level" checked={draft.level === level} onChange={() => patch({ level })}>
                                {t(`onboarding.levels.${level}`)}
                            </Choice>
                        ))}
                    </fieldset>
                    <fieldset>
                        <legend className="mb-2 font-bold">{t('onboarding.pace')}</legend>
                        <div className="grid grid-cols-4 gap-2">
                            {DAILY_MINUTES.map((n) => (
                                <button key={n} type="button" aria-pressed={draft.daily_minutes === n} onClick={() => patch({ daily_minutes: n })}
                                    className={`min-h-11 rounded-2xl border-2 text-sm font-bold ${tone(draft.daily_minutes === n)}`}>
                                    {t('onboarding.minutes', { n })}
                                </button>
                            ))}
                        </div>
                    </fieldset>
                    {motive !== 'interest' && (
                        <label className="block font-bold">
                            {t(motive === 'exam' ? 'onboarding.deadlineExam' : 'onboarding.deadlineOptional')}
                            <input type="date" className={`${FIELD} mt-1 font-normal`} min={localToday()} required={motive === 'exam'}
                                value={draft.deadline ?? ''} onChange={(e) => patch({ deadline: e.target.value || null })} />
                        </label>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className={QUIET} onClick={() => setStep(2)}>{t('onboarding.back')}</button>
                        <button type="submit" className={PRIMARY} disabled={busy || !deadlineOk}>{t('onboarding.save')}</button>
                    </div>
                </form>
            )}
        </div>
    );
}
