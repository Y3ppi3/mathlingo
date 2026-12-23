// src/components/admin/StudyMetricsSection.tsx
//
// Измерение результата (ВКР-10, docs/MEASUREMENT.md): время до сданной проверки
// с ИИ в занятиях и без него. Свой запрос — ошибка здесь не ломает остальную
// страницу качества.
import { useEffect, useState } from 'react';
import { fetchStudyMetrics, type StudyArm, type StudyReport } from '../../api/learningAdminApi';

const STEP_LABEL = { diagnostic: 'Диагностика', practice: 'Практика', recheck: 'Проверка' } as const;
const LEVEL_LABEL: Record<string, string> = { beginner: 'начинающий', intermediate: 'средний', confident: 'уверенный' };
const CELL = 'px-3 py-2 text-left align-top';

const minutes = (value: number | null) => (value == null ? 'мало данных' : `${value} мин`);

function Arm({ arm }: { arm: StudyArm }) {
    if (!arm.started) return <>—</>;
    return (
        <>
            <div className="font-semibold text-gray-900 dark:text-white">{minutes(arm.median_minutes)}</div>
            <div>дошли {arm.reached} из {arm.started}{arm.ai_used > 0 && `, спрашивали ИИ: ${arm.ai_used}`}</div>
        </>
    );
}

export default function StudyMetricsSection() {
    const [report, setReport] = useState<StudyReport | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        fetchStudyMetrics().then(setReport).catch(() => setFailed(true));
    }, []);

    return (
        <section className="space-y-3" data-testid="study-metrics">
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">Время до цели: с ИИ и без него</h2>
            {failed && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                    Не удалось загрузить измерения. Проверьте, что применены миграции базы.
                </p>
            )}
            {!report && !failed && <p className="text-sm text-gray-400 dark:text-gray-500">Загрузка...</p>}
            {report && (
                <>
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                        Цель — сданная самостоятельная проверка темы, время — всё активное время до неё. Разница считается
                        только между учениками с одним результатом диагностики и уровнем и только когда в каждой группе
                        дошли хотя бы {report.min_group}. Гипотеза «на 15% быстрее» пока не проверена.
                    </p>
                    {report.topics.length === 0 && (
                        <p className="text-sm text-gray-500 dark:text-gray-400" data-testid="study-metrics-empty">Измерений пока нет.</p>
                    )}
                    {report.topics.length > 0 && (
                        <div className="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700">
                            <table className="w-full text-xs text-gray-500 dark:text-gray-400">
                                <thead className="bg-gray-50 dark:bg-gray-800">
                                    <tr>{['Тема и старт', 'Без ИИ', 'С ИИ', 'С ИИ быстрее на'].map((h) => <th key={h} className={CELL}>{h}</th>)}</tr>
                                </thead>
                                <tbody>
                                    {report.topics.flatMap((topic) => [
                                        <tr key={topic.skill_id} className="border-t border-gray-200 dark:border-gray-700">
                                            <td className={`${CELL} font-semibold text-gray-900 dark:text-white`}>{topic.skill_name}</td>
                                            <td className={CELL}><Arm arm={topic.without_ai} /></td>
                                            <td className={CELL}><Arm arm={topic.with_ai} /></td>
                                            <td className={CELL}>{topic.saved_percent == null ? 'мало данных' : `${topic.saved_percent}%`}</td>
                                        </tr>,
                                        ...topic.strata.map((s) => (
                                            <tr key={`${topic.skill_id}-${s.correct}-${s.total}-${s.level}`}>
                                                <td className={`${CELL} pl-6`}>
                                                    диагностика {s.correct} из {s.total}{s.level && `, ${LEVEL_LABEL[s.level] ?? s.level}`}
                                                </td>
                                                <td className={CELL}><Arm arm={s.without_ai} /></td>
                                                <td className={CELL}><Arm arm={s.with_ai} /></td>
                                                <td className={CELL} />
                                            </tr>
                                        )),
                                    ])}
                                </tbody>
                            </table>
                        </div>
                    )}
                    {(report.excluded.untracked > 0 || report.excluded.mixed_access > 0) && (
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            Не вошли: время измерено не полностью — {report.excluded.untracked}, доступ к ИИ менялся по ходу — {report.excluded.mixed_access}.
                        </p>
                    )}
                    {report.estimates.length > 0 && (
                        <>
                            <h3 className="font-bold text-gray-900 dark:text-white">Оценка длительности и измеренное без ИИ</h3>
                            <div className="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700">
                                <table className="w-full text-xs text-gray-500 dark:text-gray-400">
                                    <thead className="bg-gray-50 dark:bg-gray-800">
                                        <tr>{['Тема', 'Шаг', 'В каталоге', 'Измерено', 'Отношение', 'Учеников'].map((h) => <th key={h} className={CELL}>{h}</th>)}</tr>
                                    </thead>
                                    <tbody>
                                        {report.estimates.map((e) => (
                                            <tr key={`${e.skill_id}-${e.step}`} className="border-t border-gray-200 dark:border-gray-700">
                                                <td className={CELL}>{e.skill_name}</td>
                                                <td className={CELL}>{STEP_LABEL[e.step]}</td>
                                                <td className={CELL}>{e.estimate_minutes} мин</td>
                                                <td className={CELL}>{minutes(e.measured_minutes)}</td>
                                                <td className={CELL}>{e.ratio ?? '—'}</td>
                                                <td className={CELL}>{e.learners}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </>
                    )}
                </>
            )}
        </section>
    );
}
