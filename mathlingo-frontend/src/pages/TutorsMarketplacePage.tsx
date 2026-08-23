// src/pages/TutorsMarketplacePage.tsx
// Платформа репетиторов, Фаза 1 — маркетплейс: ученик выбирает репетитора.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { GraduationCap, Check, Clock, Users, X } from 'lucide-react';
import UserAvatar from '../components/ui/UserAvatar';
import MyAssignments from '../components/tutor/MyAssignments';
import MySessions from '../components/tutor/MySessions';
import {
    listTutors, getMyTutors, getMyTutorProfile, connectToTutor,
    TutorCard, TutorConnection, ConnectionStatus,
} from '../api/tutorsApi';

// Отказ показываем ровно и без драмы: это «не сейчас», а не «вам сюда нельзя».
// Заявку можно отправить снова — кнопка на карточке остаётся.
const statusBadge = (s: Exclude<ConnectionStatus, 'none'>) => {
    if (s === 'active') {
        return { label: 'Вы занимаетесь', cls: 'bg-feather/15 text-feather-shade dark:text-feather', icon: <Check className="w-3.5 h-3.5" /> };
    }
    if (s === 'declined') {
        return { label: 'Не смог взять', cls: 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400', icon: <X className="w-3.5 h-3.5" /> };
    }
    return { label: 'Заявка отправлена', cls: 'bg-bee/15 text-bee-shade dark:text-bee', icon: <Clock className="w-3.5 h-3.5" /> };
};

const TutorsMarketplacePage = () => {
    const [tutors, setTutors] = useState<TutorCard[]>([]);
    const [myTutors, setMyTutors] = useState<TutorConnection[]>([]);
    const [isTutor, setIsTutor] = useState(false);
    const [loading, setLoading] = useState(true);
    const [connecting, setConnecting] = useState<number | null>(null);
    // Кому пишем заявку и что. Заявка без сообщения бессмысленна для репетитора:
    // раньше он видел только имя и решал вслепую.
    const [requestTo, setRequestTo] = useState<TutorCard | null>(null);
    const [message, setMessage] = useState('');

    const load = async () => {
        const [t, mt, prof] = await Promise.all([
            listTutors().catch(() => []),
            getMyTutors().catch(() => []),
            getMyTutorProfile().catch(() => null),
        ]);
        setTutors(t);
        setMyTutors(mt);
        setIsTutor(!!prof);
        setLoading(false);
    };

    useEffect(() => { load(); }, []);

    const handleConnect = async (tutorId: number) => {
        setConnecting(tutorId);
        try {
            await connectToTutor(tutorId, message.trim() || undefined);
            setTutors((prev) => prev.map((t) => t.user_id === tutorId ? { ...t, connection_status: 'pending' } : t));
            setMyTutors(await getMyTutors().catch(() => myTutors));
            setRequestTo(null);
            setMessage('');
        } finally {
            setConnecting(null);
        }
    };

    const openRequest = (tutor: TutorCard) => {
        setRequestTo(tutor);
        setMessage('');
    };

    if (loading) return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-5xl mx-auto px-4 py-10 mt-16 flex justify-center">
                <div className="w-6 h-6 border-2 border-brand border-t-transparent rounded-full animate-spin" />
            </div>
        </div>
    );

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-5xl mx-auto px-4 py-10 mt-16">

                {/* Заголовок */}
                <header className="mb-8 flex items-start justify-between gap-4 flex-wrap">
                    <div>
                        <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white">Репетиторы</h1>
                        <p className="mt-2 text-gray-500 dark:text-gray-400 max-w-xl">
                            Найдите репетитора по математике — он будет видеть ваш прогресс и заниматься с вами.
                        </p>
                    </div>
                    <Link
                        to="/tutors/me"
                        className="btn-3d bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm px-4 py-2.5 focus-visible:ring-gray-300"
                    >
                        <GraduationCap className="w-4 h-4" />
                        {isTutor ? 'Кабинет репетитора' : 'Стать репетитором'}
                    </Link>
                </header>

                {/* Ближайшие занятия (Фаза 5) */}
                <MySessions />

                {/* Задания от репетитора (Фаза 3) */}
                <MyAssignments />

                {/* Мои репетиторы */}
                {myTutors.length > 0 && (
                    <section className="mb-10">
                        <h2 className="text-sm font-extrabold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-3">
                            Мои репетиторы
                        </h2>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {myTutors.map((c) => {
                                const b = statusBadge(c.status);
                                return (
                                    <div key={c.tutor_id} className="flex items-center gap-3 card-soft p-4">
                                        <UserAvatar username={c.username} avatarId={c.avatar_id ?? undefined} size="md" />
                                        <div className="min-w-0 flex-1">
                                            <div className="font-extrabold text-gray-900 dark:text-white truncate">{c.username}</div>
                                            <div className="text-sm text-gray-500 dark:text-gray-400 truncate">{c.headline}</div>
                                        </div>
                                        <span className={`inline-flex items-center gap-1 flex-shrink-0 text-xs font-bold px-2.5 py-1 rounded-full ${b.cls}`}>
                                            {b.icon}{b.label}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                )}

                {/* Каталог */}
                <section>
                    <h2 className="text-sm font-extrabold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-3">
                        Все репетиторы
                    </h2>
                    {tutors.length === 0 ? (
                        <div className="card-soft p-10 text-center text-gray-400 dark:text-gray-500">
                            Пока никого нет. Загляните позже — или станьте репетитором сами.
                        </div>
                    ) : (
                        <div className="grid gap-4 sm:grid-cols-2">
                            {tutors.map((t) => (
                                <article key={t.user_id} className="flex flex-col card-interactive p-5">
                                    <div className="flex items-center gap-3 mb-3">
                                        <UserAvatar username={t.username} avatarId={t.avatar_id ?? undefined} size="md" />
                                        <div className="min-w-0">
                                            <div className="font-extrabold text-gray-900 dark:text-white truncate">{t.username}</div>
                                            <div className="text-sm text-gray-500 dark:text-gray-400 line-clamp-2">{t.headline}</div>
                                        </div>
                                    </div>

                                    {t.bio && <p className="text-sm text-gray-600 dark:text-gray-300 mb-3 line-clamp-3">{t.bio}</p>}

                                    {t.subjects && t.subjects.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 mb-3">
                                            {t.subjects.map((s) => (
                                                <span key={s} className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-brand/10 text-brand dark:text-brand-light">{s}</span>
                                            ))}
                                        </div>
                                    )}

                                    <div className="mt-auto flex items-center justify-between gap-3 pt-2">
                                        <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-3">
                                            {typeof t.students_count === 'number' && (
                                                <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" />{t.students_count}</span>
                                            )}
                                            {typeof t.hourly_rate === 'number' && (
                                                <span className="font-extrabold text-gray-700 dark:text-gray-200">{t.hourly_rate} ₽/ч</span>
                                            )}
                                        </div>
                                        {t.connection_status === 'none' || t.connection_status === 'declined' ? (
                                            <div className="flex items-center gap-2">
                                                {t.connection_status === 'declined' && (
                                                    <span className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-full ${statusBadge('declined').cls}`}>
                                                        {statusBadge('declined').icon}{statusBadge('declined').label}
                                                    </span>
                                                )}
                                                <button
                                                    type="button"
                                                    disabled={connecting === t.user_id}
                                                    onClick={() => openRequest(t)}
                                                    className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-4 py-2 disabled:opacity-60 focus-visible:ring-brand-light"
                                                >
                                                    {t.connection_status === 'declined' ? 'Написать снова' : 'Связаться'}
                                                </button>
                                            </div>
                                        ) : (
                                            <span className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-full ${statusBadge(t.connection_status).cls}`}>
                                                {statusBadge(t.connection_status).icon}
                                                {statusBadge(t.connection_status).label}
                                            </span>
                                        )}
                                    </div>
                                </article>
                            ))}
                        </div>
                    )}
                </section>
            </div>

            {/* Заявка репетитору */}
            {requestTo && (
                <div
                    className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4"
                    onClick={() => setRequestTo(null)}
                >
                    <div
                        className="w-full max-w-md bg-white dark:bg-gray-800 rounded-3xl p-6 shadow-xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-3 mb-1">
                            <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">
                                Заявка репетитору {requestTo.username}
                            </h3>
                            <button
                                type="button"
                                onClick={() => setRequestTo(null)}
                                aria-label="Закрыть"
                                className="w-8 h-8 rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 flex items-center justify-center transition-colors"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                            Напишите пару строк о себе: класс, к чему готовитесь, что даётся тяжело.
                            Так репетитору есть на что ответить.
                        </p>
                        <textarea
                            value={message}
                            onChange={(e) => setMessage(e.target.value)}
                            rows={4}
                            maxLength={1000}
                            autoFocus
                            placeholder="11 класс, готовлюсь к ЕГЭ. Тяжело даются параметры и стереометрия."
                            className="w-full px-3.5 py-2.5 rounded-2xl bg-gray-50 dark:bg-gray-900 border-2 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors resize-y"
                        />
                        <div className="mt-4 flex items-center justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setRequestTo(null)}
                                className="text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 px-4 py-2.5 transition-colors"
                            >
                                Отмена
                            </button>
                            <button
                                type="button"
                                disabled={connecting === requestTo.user_id}
                                onClick={() => handleConnect(requestTo.user_id)}
                                className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-5 py-2.5 disabled:opacity-60 focus-visible:ring-brand-light"
                            >
                                {connecting === requestTo.user_id ? 'Отправляю…' : 'Отправить заявку'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default TutorsMarketplacePage;
