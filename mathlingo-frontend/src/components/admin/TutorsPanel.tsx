// src/components/admin/TutorsPanel.tsx
//
// Модерация заявок на репетиторство. До этой панели админка про репетиторов не
// знала ничего: профиль публиковался сразу при сохранении, и в каталоге
// оказывались черновики.
//
// Отказ и снятие с публикации требуют причины — репетитор увидит её в кабинете
// и сможет исправить профиль. Отказ без объяснения нечем отработать.
//
// Только superadmin: здесь решается допуск живого человека к ученикам, а не
// судьба текста. Backend перепроверяет это независимо (CAN_MANAGE_TUTORS).
import { useEffect, useState } from 'react';
import { AxiosError } from 'axios';
import {
    fetchTutorApplications, approveTutor, rejectTutor, unpublishTutor,
    AdminTutorRow, TutorModerationStatus, TUTOR_QUEUE_CHANGED,
} from '../../api/adminApi';

const STATUS_LABELS: Record<TutorModerationStatus, string> = {
    draft: 'Черновик',
    pending: 'Ждёт решения',
    approved: 'В каталоге',
    rejected: 'Отклонён',
};

const STATUS_CLS: Record<TutorModerationStatus, string> = {
    draft: 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400',
    pending: 'bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300',
    approved: 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    rejected: 'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300',
};

const FILTERS: { key: TutorModerationStatus | 'all'; label: string }[] = [
    { key: 'pending', label: 'Ждут решения' },
    { key: 'approved', label: 'В каталоге' },
    { key: 'rejected', label: 'Отклонённые' },
    { key: 'draft', label: 'Черновики' },
    { key: 'all', label: 'Все' },
];

const inputCls = "w-full px-3 py-2.5 bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent transition-colors";

const fmtDate = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

const TutorsPanel = () => {
    const [rows, setRows] = useState<AdminTutorRow[]>([]);
    const [filter, setFilter] = useState<TutorModerationStatus | 'all'>('pending');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<number | null>(null);

    // Форма причины открыта для одного репетитора за раз: 'reject' | 'unpublish'.
    const [noteFor, setNoteFor] = useState<{ userId: number; mode: 'reject' | 'unpublish' } | null>(null);
    const [note, setNote] = useState('');

    const load = async (status: TutorModerationStatus | 'all') => {
        try {
            setLoading(true);
            setRows(await fetchTutorApplications(status === 'all' ? undefined : status));
            setError('');
        } catch {
            setError('Не удалось загрузить заявки репетиторов');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        // Форму причины закрываем вместе со сменой фильтра: строка, к которой
        // она относилась, может исчезнуть из выдачи.
        setNoteFor(null);
        load(filter);
    }, [filter]);

    const run = async (userId: number, fn: () => Promise<AdminTutorRow>) => {
        setBusy(userId);
        setError('');
        try {
            await fn();
            setNoteFor(null);
            setNote('');
            await load(filter);
            window.dispatchEvent(new Event(TUTOR_QUEUE_CHANGED));
        } catch (err) {
            const detail = (err as AxiosError<{ detail?: string }>).response?.data?.detail;
            setError(detail || (err as Error).message || 'Действие не выполнено');
        } finally {
            setBusy(null);
        }
    };

    const openNote = (userId: number, mode: 'reject' | 'unpublish') => {
        setNoteFor({ userId, mode });
        setNote('');
    };

    return (
        <div>
            <div className="mb-6">
                <h2 className="text-xl font-semibold text-gray-900 dark:text-white transition-colors">Репетиторы</h2>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400 transition-colors">
                    Заявки на репетиторство. В каталог попадает только принятый профиль.
                </p>
            </div>

            <div className="mb-5 flex flex-wrap gap-2">
                {FILTERS.map((f) => (
                    <button
                        key={f.key}
                        type="button"
                        onClick={() => setFilter(f.key)}
                        className={`px-3.5 py-2 rounded-xl text-sm font-medium transition-colors ${
                            filter === f.key
                                ? 'bg-brand text-white'
                                : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                        }`}
                    >
                        {f.label}
                    </button>
                ))}
            </div>

            {error && (
                <div className="mb-5 px-4 py-3 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 rounded-xl text-sm transition-colors">
                    {error}
                </div>
            )}

            {loading ? (
                <div className="flex items-center justify-center py-16">
                    <div className="flex items-center gap-3 text-gray-400 dark:text-gray-500">
                        <div className="w-5 h-5 border-2 border-brand border-t-transparent rounded-full animate-spin" />
                        Загрузка...
                    </div>
                </div>
            ) : rows.length === 0 ? (
                <div className="py-16 text-center text-gray-400 dark:text-gray-500 transition-colors">
                    {filter === 'pending' ? 'Заявок, ждущих решения, нет.' : 'Пусто.'}
                </div>
            ) : (
                <div className="space-y-3">
                    {rows.map((r) => (
                        <div
                            key={r.user_id}
                            className="p-5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl transition-colors"
                        >
                            <div className="flex items-start justify-between gap-4 flex-wrap">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2.5 flex-wrap">
                                        <span className="font-semibold text-gray-900 dark:text-white">{r.username}</span>
                                        <span className={`text-xs font-medium px-2.5 py-0.5 rounded-full ${STATUS_CLS[r.status]}`}>
                                            {STATUS_LABELS[r.status]}
                                        </span>
                                        {/* Принят, но сам себя скрыл — иначе «в каталоге» вводит в заблуждение. */}
                                        {r.status === 'approved' && !r.is_listed && (
                                            <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">
                                                скрыт самим репетитором
                                            </span>
                                        )}
                                    </div>
                                    <div className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{r.email}</div>
                                </div>
                                <div className="text-xs text-gray-400 dark:text-gray-500 text-right">
                                    <div>заявка: {fmtDate(r.applied_at)}</div>
                                    <div>рассмотрена: {fmtDate(r.reviewed_at)}{r.reviewed_by ? ` · ${r.reviewed_by}` : ''}</div>
                                </div>
                            </div>

                            <div className="mt-3 font-medium text-gray-900 dark:text-white">{r.headline}</div>
                            {r.bio && (
                                <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-300 whitespace-pre-line">{r.bio}</p>
                            )}

                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                {(r.subjects ?? []).map((s) => (
                                    <span key={s} className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-brand/10 text-brand dark:text-brand-light">{s}</span>
                                ))}
                                {typeof r.hourly_rate === 'number' && (
                                    <span className="text-xs text-gray-500 dark:text-gray-400">{r.hourly_rate} ₽/ч</span>
                                )}
                                <span className="text-xs text-gray-400 dark:text-gray-500">
                                    учеников: {r.students_active}
                                    {r.students_pending > 0 && ` (+${r.students_pending} в заявках)`}
                                </span>
                            </div>

                            {r.review_note && (
                                <div className="mt-3 px-3.5 py-2.5 bg-gray-50 dark:bg-gray-700/50 rounded-xl text-sm text-gray-600 dark:text-gray-300">
                                    Решение: {r.review_note}
                                </div>
                            )}

                            {/* Форма причины — для отказа и снятия с публикации. */}
                            {noteFor?.userId === r.user_id ? (
                                <div className="mt-4">
                                    <textarea
                                        value={note}
                                        onChange={(e) => setNote(e.target.value)}
                                        rows={2}
                                        autoFocus
                                        placeholder={noteFor.mode === 'reject'
                                            ? 'Что поправить в профиле, чтобы заявку приняли'
                                            : 'Почему профиль снимается с публикации'}
                                        className={inputCls}
                                    />
                                    <div className="mt-2.5 flex items-center gap-2">
                                        <button
                                            type="button"
                                            disabled={busy === r.user_id || note.trim().length < 10}
                                            onClick={() => run(r.user_id, () => (
                                                noteFor.mode === 'reject'
                                                    ? rejectTutor(r.user_id, note.trim())
                                                    : unpublishTutor(r.user_id, note.trim())
                                            ))}
                                            className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-50"
                                        >
                                            {noteFor.mode === 'reject' ? 'Отклонить' : 'Снять с публикации'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setNoteFor(null)}
                                            className="px-4 py-2 text-sm font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                                        >
                                            Отмена
                                        </button>
                                        {note.trim().length < 10 && (
                                            <span className="text-xs text-gray-400 dark:text-gray-500">причина обязательна</span>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <div className="mt-4 flex flex-wrap items-center gap-2">
                                    {r.status !== 'approved' && (
                                        <button
                                            type="button"
                                            disabled={busy === r.user_id}
                                            onClick={() => run(r.user_id, () => approveTutor(r.user_id))}
                                            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-50"
                                        >
                                            Принять
                                        </button>
                                    )}
                                    {r.status === 'pending' && (
                                        <button
                                            type="button"
                                            disabled={busy === r.user_id}
                                            onClick={() => openNote(r.user_id, 'reject')}
                                            className="px-4 py-2 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 rounded-xl text-sm font-medium transition-colors disabled:opacity-50"
                                        >
                                            Отклонить
                                        </button>
                                    )}
                                    {r.status === 'approved' && (
                                        <button
                                            type="button"
                                            disabled={busy === r.user_id}
                                            onClick={() => openNote(r.user_id, 'unpublish')}
                                            className="px-4 py-2 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 rounded-xl text-sm font-medium transition-colors disabled:opacity-50"
                                        >
                                            Снять с публикации
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default TutorsPanel;
