// src/pages/TutorDashboardPage.tsx
// Платформа репетиторов, Фаза 1 — кабинет репетитора: профиль + свои ученики.
import { useEffect, useState, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, ChevronRight, CalendarDays, X } from 'lucide-react';
import UserAvatar from '../components/ui/UserAvatar';
import SessionAgenda from '../components/tutor/SessionAgenda';
import TutorContentLibrary from '../components/tutor/TutorContentLibrary';
import TutorApplicationStatus from '../components/tutor/TutorApplicationStatus';
import {
    getMyTutorProfile, upsertMyTutorProfile, getMyStudents, acceptStudent, declineStudent,
    getMyAgenda, cancelSession, getApplicationCheck, applyForTutoring,
    StudentCard, TutorSessionCard, TutorApplicationCheck, TutorModerationStatus,
} from '../api/tutorsApi';

// Сообщение сервера читаем как есть: бэкенд пишет причину по-русски и
// понятнее общего «что-то пошло не так» (например, чего не хватает заявке).
const errorText = (err: unknown, fallback: string): string => {
    const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
    return typeof detail === 'string' && detail ? detail : fallback;
};

const TutorDashboardPage = () => {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [students, setStudents] = useState<StudentCard[]>([]);
    const [responding, setResponding] = useState<number | null>(null);
    const [agenda, setAgenda] = useState<TutorSessionCard[]>([]);
    const [cancelling, setCancelling] = useState<number | null>(null);

    // Поля профиля
    const [headline, setHeadline] = useState('');
    const [bio, setBio] = useState('');
    const [subjectsText, setSubjectsText] = useState('');
    const [rateText, setRateText] = useState('');
    const [isListed, setIsListed] = useState(true);
    const [isTutor, setIsTutor] = useState(false);

    // Модерация заявки
    const [status, setStatus] = useState<TutorModerationStatus | null>(null);
    const [reviewNote, setReviewNote] = useState<string | null>(null);
    const [check, setCheck] = useState<TutorApplicationCheck | null>(null);
    const [applying, setApplying] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    useEffect(() => {
        (async () => {
            const [prof, st, ag, chk] = await Promise.all([
                getMyTutorProfile().catch(() => null),
                getMyStudents().catch(() => []),
                getMyAgenda().catch(() => []),
                getApplicationCheck().catch(() => null),
            ]);
            if (prof) {
                setIsTutor(true);
                setHeadline(prof.headline);
                setBio(prof.bio ?? '');
                setSubjectsText((prof.subjects ?? []).join(', '));
                setRateText(prof.hourly_rate != null ? String(prof.hourly_rate) : '');
                setIsListed(prof.is_listed);
                setStatus(prof.status);
                setReviewNote(prof.review_note ?? null);
            }
            setCheck(chk);
            setStudents(st);
            setAgenda(ag);
            setLoading(false);
        })();
    }, []);

    const save = async (e: FormEvent) => {
        e.preventDefault();
        if (headline.trim().length < 3) return;
        setSaving(true);
        setSaved(false);
        setFormError(null);
        try {
            const subjects = subjectsText.split(',').map((s) => s.trim()).filter(Boolean);
            const rate = rateText.trim() ? parseInt(rateText, 10) : null;
            const prof = await upsertMyTutorProfile({
                headline: headline.trim(),
                bio: bio.trim() || null,
                subjects: subjects.length ? subjects : null,
                hourly_rate: Number.isFinite(rate as number) ? rate : null,
                is_listed: isListed,
            });
            setIsTutor(true);
            setStatus(prof.status);
            setSaved(true);
            // Список недостающего считает бэкенд — после сохранения он меняется,
            // поэтому перезапрашиваем, а не пересчитываем локально.
            setCheck(await getApplicationCheck().catch(() => null));
        } catch (err) {
            setFormError(errorText(err, 'Не получилось сохранить профиль'));
        } finally {
            setSaving(false);
        }
    };

    const apply = async () => {
        setApplying(true);
        setFormError(null);
        try {
            const prof = await applyForTutoring();
            setStatus(prof.status);
            setReviewNote(prof.review_note ?? null);
            setCheck(await getApplicationCheck().catch(() => null));
        } catch (err) {
            setFormError(errorText(err, 'Не получилось отправить заявку'));
        } finally {
            setApplying(false);
        }
    };

    const respond = async (studentId: number, accept: boolean) => {
        setResponding(studentId);
        try {
            const updated = accept ? await acceptStudent(studentId) : await declineStudent(studentId);
            setStudents((prev) => prev.map((s) => s.student_id === studentId ? updated : s));
        } finally {
            setResponding(null);
        }
    };

    const cancelMeeting = async (id: number) => {
        setCancelling(id);
        try {
            await cancelSession(id);
            setAgenda((prev) => prev.filter((s) => s.id !== id));
        } finally {
            setCancelling(null);
        }
    };

    if (loading) return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16 flex justify-center">
                <div className="w-6 h-6 border-2 border-brand border-t-transparent rounded-full animate-spin" />
            </div>
        </div>
    );

    const pending = students.filter((s) => s.status === 'pending');
    const active = students.filter((s) => s.status === 'active');
    const declined = students.filter((s) => s.status === 'declined');
    const locked = status === 'pending';

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-10 mt-16">
                <Link to="/tutors" className="inline-flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors mb-4">
                    <ArrowLeft className="w-4 h-4" /> К репетиторам
                </Link>

                <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white mb-1">Кабинет репетитора</h1>
                <p className="text-gray-500 dark:text-gray-400 mb-6">
                    Заполните профиль и отправьте заявку — после проверки вы появитесь в каталоге.
                </p>

                <TutorApplicationStatus
                    status={status}
                    reviewNote={reviewNote}
                    check={check}
                    onApply={apply}
                    applying={applying}
                />

                {/* Профиль */}
                <form onSubmit={save} className="card-soft p-6 space-y-4 mb-10">
                    {/* Пока заявка на рассмотрении, правки закрыты: модератор и автор
                        должны видеть один и тот же текст. */}
                    <fieldset disabled={locked} className="space-y-4 disabled:opacity-60">
                        <div>
                            <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1.5">Заголовок *</label>
                            <input
                                value={headline}
                                onChange={(e) => setHeadline(e.target.value)}
                                placeholder="Репетитор по математике, ЕГЭ и ОГЭ"
                                maxLength={140}
                                className="w-full px-3.5 py-2.5 rounded-2xl bg-gray-50 dark:bg-gray-900 border-2 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1.5">О себе</label>
                            <textarea
                                value={bio}
                                onChange={(e) => setBio(e.target.value)}
                                rows={4}
                                placeholder="Опыт, подход, форматы занятий…"
                                className="w-full px-3.5 py-2.5 rounded-2xl bg-gray-50 dark:bg-gray-900 border-2 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors resize-y"
                            />
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <div>
                                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1.5">Направления</label>
                                <input
                                    value={subjectsText}
                                    onChange={(e) => setSubjectsText(e.target.value)}
                                    placeholder="Алгебра, Производные, ЕГЭ"
                                    className="w-full px-3.5 py-2.5 rounded-2xl bg-gray-50 dark:bg-gray-900 border-2 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                                />
                                <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">через запятую</p>
                            </div>
                            <div>
                                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1.5">Ставка, ₽/час</label>
                                <input
                                    value={rateText}
                                    onChange={(e) => setRateText(e.target.value.replace(/[^0-9]/g, ''))}
                                    inputMode="numeric"
                                    placeholder="1500"
                                    className="w-full px-3.5 py-2.5 rounded-2xl bg-gray-50 dark:bg-gray-900 border-2 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                                />
                            </div>
                        </div>
                        <label className="flex items-center gap-2.5 cursor-pointer select-none">
                            <input type="checkbox" checked={isListed} onChange={(e) => setIsListed(e.target.checked)} className="w-4 h-4 rounded accent-brand" />
                            <span className="text-sm font-semibold text-gray-700 dark:text-gray-300">Показывать меня в каталоге</span>
                        </label>
                    </fieldset>

                    <div className="flex items-center gap-3 pt-1">
                        <button
                            type="submit"
                            disabled={saving || locked || headline.trim().length < 3}
                            className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-5 py-2.5 disabled:opacity-60 focus-visible:ring-brand-light"
                        >
                            {saving ? 'Сохраняю…' : isTutor ? 'Сохранить' : 'Сохранить черновик'}
                        </button>
                        {saved && <span className="text-sm font-bold text-feather-shade dark:text-feather inline-flex items-center gap-1"><Check className="w-4 h-4" />Сохранено</span>}
                    </div>
                    {formError && (
                        <p className="text-sm font-semibold text-cardinal">{formError}</p>
                    )}
                </form>

                {/* Ближайшие занятия (календарь репетитора, Фаза 5) */}
                {agenda.length > 0 && (
                    <section className="mb-10">
                        <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-3 inline-flex items-center gap-2">
                            <CalendarDays className="w-5 h-5 text-brand" /> Ближайшие занятия
                            <span className="text-gray-400 dark:text-gray-500 font-bold">· {agenda.length}</span>
                        </h2>
                        <SessionAgenda items={agenda} side="tutor" onCancel={cancelMeeting} busyId={cancelling} />
                        <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
                            Запланировать новое занятие можно на странице ученика.
                        </p>
                    </section>
                )}

                {/* Свой контент (Фаза 4) */}
                <TutorContentLibrary />

                {/* Ученики */}
                <section>
                    <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-3">
                        Мои ученики {students.length > 0 && <span className="text-gray-400 dark:text-gray-500 font-bold">· {active.length} активных</span>}
                    </h2>

                    {students.length === 0 ? (
                        <p className="text-sm text-gray-400 dark:text-gray-500 card-soft p-6 text-center">
                            Пока никто не записался. Ученики находят вас в каталоге.
                        </p>
                    ) : (
                        <div className="space-y-3">
                            {pending.length > 0 && (
                                <div>
                                    <div className="text-xs font-extrabold text-bee-shade dark:text-bee uppercase tracking-wide mb-2">Заявки ({pending.length})</div>
                                    <div className="space-y-2">
                                        {pending.map((s) => (
                                            <div key={s.student_id} className="bg-white dark:bg-gray-800 border-2 border-bee/40 rounded-2xl p-4 transition-colors">
                                                <div className="flex items-center gap-3">
                                                    <UserAvatar username={s.username} avatarId={s.avatar_id ?? undefined} size="md" />
                                                    <div className="min-w-0 flex-1">
                                                        <div className="font-extrabold text-gray-900 dark:text-white truncate">{s.username}</div>
                                                        <div className="text-sm text-gray-500 dark:text-gray-400 truncate">{s.email}</div>
                                                    </div>
                                                    <div className="flex flex-shrink-0 items-center gap-2">
                                                        <button
                                                            type="button"
                                                            disabled={responding === s.student_id}
                                                            onClick={() => respond(s.student_id, true)}
                                                            className="btn-3d bg-feather hover:bg-feather-shade border-feather-shade text-white text-sm px-4 py-2 disabled:opacity-60 focus-visible:ring-feather-light"
                                                        >
                                                            {responding === s.student_id ? '…' : 'Принять'}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={responding === s.student_id}
                                                            onClick={() => respond(s.student_id, false)}
                                                            aria-label={`Отклонить заявку: ${s.username}`}
                                                            title="Отклонить"
                                                            className="w-9 h-9 rounded-xl border-2 border-gray-200 dark:border-gray-700 text-gray-400 dark:text-gray-500 hover:text-cardinal hover:border-cardinal/40 flex items-center justify-center transition-colors disabled:opacity-60"
                                                        >
                                                            <X className="w-4 h-4" />
                                                        </button>
                                                    </div>
                                                </div>
                                                {/* Сообщение ученика: до него решение принималось по одному имени. */}
                                                {s.message && (
                                                    <p className="mt-3 text-sm text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-900 rounded-xl px-3.5 py-2.5 whitespace-pre-line">
                                                        {s.message}
                                                    </p>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {active.length > 0 && (
                                <div>
                                    <div className="text-xs font-extrabold text-feather-shade dark:text-feather uppercase tracking-wide mb-2">Занимаются ({active.length})</div>
                                    <div className="space-y-2">
                                        {active.map((s) => (
                                            <Link
                                                key={s.student_id}
                                                to={`/tutors/students/${s.student_id}`}
                                                className="flex items-center gap-3 card-interactive p-4"
                                            >
                                                <UserAvatar username={s.username} avatarId={s.avatar_id ?? undefined} size="md" />
                                                <div className="min-w-0 flex-1">
                                                    <div className="font-extrabold text-gray-900 dark:text-white truncate">{s.username}</div>
                                                    <div className="text-sm text-gray-500 dark:text-gray-400 truncate">{s.email}</div>
                                                </div>
                                                <span className="flex-shrink-0 inline-flex items-center gap-1 text-xs font-bold text-brand dark:text-brand-light">
                                                    Прогресс <ChevronRight className="w-4 h-4" />
                                                </span>
                                            </Link>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {declined.length > 0 && (
                                <div>
                                    <div className="text-xs font-extrabold text-gray-400 dark:text-gray-500 uppercase tracking-wide mb-2">Отклонённые ({declined.length})</div>
                                    <div className="space-y-2">
                                        {declined.map((s) => (
                                            <div key={s.student_id} className="flex items-center gap-3 card-soft p-4 opacity-70">
                                                <UserAvatar username={s.username} avatarId={s.avatar_id ?? undefined} size="md" />
                                                <div className="min-w-0 flex-1">
                                                    <div className="font-extrabold text-gray-900 dark:text-white truncate">{s.username}</div>
                                                    <div className="text-sm text-gray-500 dark:text-gray-400 truncate">{s.email}</div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
};

export default TutorDashboardPage;
