import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import MyGroupSection from '../components/roles/MyGroupSection';
import { useNavigate, Link } from 'react-router-dom';
import { useUser } from '../hooks/useUser';
import AvatarSelector from '../components/ui/AvatarSelector';
import Input from '../components/ui/Input';
import { ArrowLeft, Save, User, Image, Mail, Lock, Bell, Trash2, Lightbulb, Palette } from 'lucide-react';
import { readAssistantPrefs, writeAssistantPrefs } from '../features/assistant/prefs';
import { useTranslation } from 'react-i18next';
import MascotSettings from '../features/mascot/MascotSettings';

// Раздел оформления грузится отдельным чанком: страница настроек входит в основной.
const AppearanceSettings = lazy(() => import('../appearance/AppearanceSettings'));

type NotificationKey = 'email' | 'browser' | 'weekly' | 'achievements';

interface NotificationSettings {
    email: boolean;
    browser: boolean;
    weekly: boolean;
    achievements: boolean;
}

const ProfileSettingsPage = () => {
    const { user, loading, error, refreshUserData, updateUserProfile } = useUser();
    const { t } = useTranslation('profile');
    const navigate = useNavigate();
    const isMounted = useRef(true);

    const [formData, setFormData] = useState({
        username: '',
        avatarId: undefined as number | undefined,
    });
    const [originalData, setOriginalData] = useState({
        username: '',
        avatarId: undefined as number | undefined,
    });

    const [formError, setFormError]           = useState('');
    const [isSaving, setIsSaving]             = useState(false);
    const [successMessage, setSuccessMessage] = useState('');
    const [formKey, setFormKey]               = useState(Date.now());

    const [passwords, setPasswords] = useState({
        current: '', next: '', confirm: '',
    });

    const [notifications, setNotifications] = useState<NotificationSettings>({
        email: true, browser: false, weekly: true, achievements: true,
    });

    useEffect(() => {
        if (user) {
            const userData = { username: user.username, avatarId: user.avatarId ?? undefined };
            setFormData(userData);
            setOriginalData(userData);
        }
    }, [user]);

    useEffect(() => {
        return () => { isMounted.current = false; };
    }, []);

    const hasFormChanges = useCallback(() =>
            formData.username !== originalData.username ||
            formData.avatarId !== originalData.avatarId,
        [formData, originalData]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!hasFormChanges()) {
            setSuccessMessage(t('settingsPage.noChanges'));
            return;
        }

        setFormError('');
        setSuccessMessage('');
        setIsSaving(true);

        try {
            const updateData: { username?: string; avatarId?: number | null } = {};
            if (formData.username !== originalData.username) updateData.username = formData.username;
            if (formData.avatarId !== originalData.avatarId) updateData.avatarId = formData.avatarId ?? null;

            // Через useUser().updateUserProfile (общий axios-инстанс api), а не
            // отдельный raw fetch — тот брал X-CSRF-Token из
            // meta[name="csrf-token"], которого в приложении никогда не
            // существовало (токен живёт только в JS-модуле studentApi.ts),
            // так что обновление профиля тут всегда падало с 403.
            const result = await updateUserProfile(updateData) as { success: boolean; canceled?: boolean };
            if (result.canceled) return;

            setSuccessMessage(t('settingsPage.saved'));

            const freshUser = await refreshUserData();
            if (freshUser && isMounted.current) {
                const freshData = { username: freshUser.username, avatarId: freshUser.avatarId ?? undefined };
                setFormData(freshData);
                setOriginalData(freshData);
                setFormKey(Date.now());
            }
        } catch (err) {
            setFormError(t('settingsPage.saveFailed', { message: err instanceof Error ? err.message : t('unknown', { ns: 'errors' }) }));
        } finally {
            if (isMounted.current) setIsSaving(false);
        }
    };

    // Настройка помощника хранится на устройстве (mathlingo.assistant) —
    // та же, что переключатель в самом помощнике.
    const [assistantPrefs, setAssistantPrefs] = useState(readAssistantPrefs);
    const toggleAssistantProactive = () => {
        const next = { ...assistantPrefs, proactive: !assistantPrefs.proactive };
        setAssistantPrefs(next);
        writeAssistantPrefs(next);
    };

    const toggleNotification = (key: NotificationKey) => {
        setNotifications(prev => ({ ...prev, [key]: !prev[key] }));
    };

    const notificationItems: { key: NotificationKey; label: string; desc: string }[] =
        (['email', 'browser', 'weekly', 'achievements'] as const).map((key) => ({
            key,
            label: t(`settingsPage.notif.${key}.label`),
            desc: t(`settingsPage.notif.${key}.desc`),
        }));

    // — Loading —
    if (loading) {
        return (
            <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
                <div className="container mx-auto px-4 mt-16 flex justify-center items-center h-96">
                    <div className="flex items-center gap-3 text-gray-400 dark:text-slate-400">
                        <div className="w-5 h-5 border-2 border-brand border-t-transparent rounded-full animate-spin" />
                        {t('loading', { ns: 'common' })}
                    </div>
                </div>
            </div>
        );
    }

    // — Error —
    if (error || !user) {
        return (
            <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
                <div className="container mx-auto px-4 mt-16 py-8">
                    <div className="card-soft p-8 text-center">
                        <p className="text-cardinal dark:text-red-400 text-lg mb-4">
                            {error || t('loadFailed')}
                        </p>
                        <Link
                            to="/dashboard"
                            className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-5 py-2.5 focus-visible:ring-brand-light"
                        >
                            {t('backHome', { ns: 'common' })}
                        </Link>
                    </div>
                </div>
            </div>
        );
    }

    const isFormChanged = hasFormChanges();

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="max-w-3xl mx-auto px-4 py-8 mt-16">

                {/* Заголовок */}
                <div className="mb-8 flex items-center gap-4">
                    <button
                        onClick={() => navigate('/profile')}
                        style={{padding: 0}} // глобальный button { padding: 0.6em 1.2em } из index.css ломает w-10 h-10
                        className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border-2 border-gray-200 dark:border-slate-700 text-gray-500 dark:text-slate-400 hover:text-brand dark:hover:text-brand-light hover:border-brand/40 dark:hover:border-brand/40 transition-all"
                        aria-label={t('settingsPage.backToProfile')}
                    >
                        <ArrowLeft className="w-5 h-5"/>
                    </button>
                    <div className="min-w-0">
                        <h1 className="text-2xl sm:text-3xl font-extrabold text-gray-900 dark:text-white transition-colors break-words hyphens-auto">
                            {t('settingsPage.title')}
                        </h1>
                        <p className="text-gray-400 dark:text-slate-400 mt-0.5 text-sm transition-colors">
                            {t('settingsPage.subtitle')}
                        </p>
                    </div>
                </div>

                <form key={formKey} onSubmit={handleSubmit} className="space-y-6">

                    {/* Уведомления формы */}
                    {formError && (
                        <div
                            className="bg-cardinal/10 border-2 border-cardinal/20 rounded-2xl px-4 py-3 text-cardinal dark:text-red-400 text-sm font-semibold transition-colors">
                            {formError}
                        </div>
                    )}
                    {successMessage && (
                        <div className="bg-feather/10 border-2 border-feather/20 rounded-2xl px-4 py-3 text-feather-shade dark:text-feather text-sm font-semibold transition-colors">
                            {successMessage}
                        </div>
                    )}

                    {/* — Имя пользователя — */}
                    <div className="card-soft p-6">
                        <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2 transition-colors">
                            <User className="w-5 h-5 text-brand dark:text-brand-light" />
                            {t('settingsPage.basic')}
                        </h2>
                        <label htmlFor="username-field" className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1.5 uppercase tracking-wider transition-colors">
                            {t('settingsPage.username')}
                        </label>
                        <Input
                            id="username-field"
                            name="username"
                            type="text"
                            value={formData.username}
                            onChange={e => setFormData(prev => ({ ...prev, username: e.target.value }))}
                            required
                        />
                        <div className="mt-5 flex justify-end">
                            <button
                                type="submit"
                                disabled={isSaving || !isFormChanged}
                                className={`btn-3d text-sm px-6 py-2.5 ${
                                    isFormChanged && !isSaving
                                        ? 'bg-brand hover:bg-brand-dark border-brand-deep text-white focus-visible:ring-brand-light'
                                        : 'bg-gray-100 dark:bg-slate-700 border-gray-200 dark:border-slate-600 text-gray-400 dark:text-slate-500 cursor-not-allowed'
                                }`}
                            >
                                <Save className="w-4 h-4" />
                                {isSaving ? t('saving', { ns: 'common' }) : t('save', { ns: 'common' })}
                            </button>
                        </div>
                    </div>

                    {/* — Аватар — */}
                    <div className="card-soft p-6">
                        <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2 transition-colors">
                            <Image className="w-5 h-5 text-brand dark:text-brand-light" />
                            {t('settingsPage.avatar')}
                        </h2>
                        <AvatarSelector
                            selectedAvatar={formData.avatarId}
                            onSelect={id => setFormData(prev => ({ ...prev, avatarId: id }))}
                        />
                        <p className="text-xs text-gray-400 dark:text-slate-500 mt-3 transition-colors">
                            {t('settingsPage.avatarHint')}
                        </p>
                    </div>

                    {/* — Email — */}
                    <div className="card-soft p-6">
                        <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2 transition-colors">
                            <Mail className="w-5 h-5 text-brand dark:text-brand-light" />
                            Email
                        </h2>
                        <div className="bg-gray-50 dark:bg-gray-700/50 border-2 border-gray-200 dark:border-slate-600 rounded-2xl px-4 py-3 transition-colors">
                            <p className="text-sm font-bold text-gray-900 dark:text-white transition-colors">
                                {user.email}
                            </p>
                        </div>
                        <p className="text-xs text-gray-400 dark:text-slate-500 mt-2 transition-colors">
                            {t('settingsPage.emailLocked')}
                        </p>
                    </div>

                </form>

                {/* — Смена пароля — (отдельно от form) */}
                <div className="mt-6 card-soft p-6">
                    <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2 transition-colors">
                        <Lock className="w-5 h-5 text-brand dark:text-brand-light" />
                        {t('settingsPage.password')}
                    </h2>
                    <div className="grid sm:grid-cols-3 gap-4">
                        {(['current', 'next', 'confirm'] as const).map((key, i) => (
                            <div key={key}>
                                <label className="block text-xs font-medium text-gray-400 dark:text-slate-400 mb-1.5 uppercase tracking-wider transition-colors">
                                    {[t('settingsPage.currentPassword'), t('settingsPage.newPassword'), t('settingsPage.confirmPassword')][i]}
                                </label>
                                <input
                                    type="password"
                                    placeholder="••••••••"
                                    value={passwords[key]}
                                    onChange={e => setPasswords(prev => ({ ...prev, [key]: e.target.value }))}
                                    className="w-full bg-white dark:bg-gray-900/80 border-2 border-gray-200 dark:border-slate-600 focus:border-brand focus:ring-2 focus:ring-brand/20 rounded-2xl px-4 py-2.5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 outline-none transition-all text-sm"
                                />
                            </div>
                        ))}
                    </div>
                    <div className="mt-4">
                        <button className="btn-3d bg-white dark:bg-slate-700 hover:bg-gray-50 dark:hover:bg-slate-600 border-gray-200 dark:border-slate-600 text-gray-700 dark:text-white text-sm px-6 py-2.5 focus-visible:ring-gray-300">
                            {t('settingsPage.changePassword')}
                        </button>
                    </div>
                </div>

                {/* — Уведомления — */}
                <div className="mt-6 card-soft p-6">
                    <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2 transition-colors">
                        <Bell className="w-5 h-5 text-brand dark:text-brand-light" />
                        {t('settingsPage.notifications')}
                    </h2>
                    <div className="space-y-4">
                        {notificationItems.map(n => (
                            <div key={n.key} className="flex items-center justify-between py-1">
                                <div>
                                    <div className="text-sm font-bold text-gray-900 dark:text-white transition-colors">{n.label}</div>
                                    <div className="text-xs text-gray-400 dark:text-slate-500 transition-colors">{n.desc}</div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => toggleNotification(n.key)}
                                    aria-label={t('settingsPage.toggle', { label: n.label })}
                                    className={`relative w-12 h-6 rounded-full transition-all ${
                                        notifications[n.key] ? 'bg-brand' : 'bg-gray-200 dark:bg-slate-700'
                                    }`}
                                >
                                    <div className={`absolute top-1 w-4 h-4 rounded-full bg-white shadow transition-all ${
                                        notifications[n.key] ? 'left-7' : 'left-1'
                                    }`} />
                                </button>
                            </div>
                        ))}
                    </div>
                </div>

                {/* — Помощник Чубзик — */}
                <div className="mt-6 card-soft p-6">
                    <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2 transition-colors">
                        <Lightbulb className="w-5 h-5 text-brand dark:text-brand-light" />
                        {t('settingsPage.assistant')}
                    </h2>
                    <div className="flex items-center justify-between gap-4 py-1">
                        <div>
                            <div className="text-sm font-bold text-gray-900 dark:text-white transition-colors">{t('settingsPage.assistantProactive')}</div>
                            <div className="text-xs text-gray-400 dark:text-slate-500 transition-colors">{t('settingsPage.assistantProactiveDesc')}</div>
                        </div>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={assistantPrefs.proactive}
                            onClick={toggleAssistantProactive}
                            aria-label={t('settingsPage.toggle', { label: t('settingsPage.assistantProactive') })}
                            data-testid="settings-assistant-proactive"
                            className={`relative flex-shrink-0 w-12 h-6 rounded-full transition-all ${
                                assistantPrefs.proactive ? 'bg-brand' : 'bg-gray-200 dark:bg-slate-700'
                            }`}
                        >
                            <div className={`absolute top-1 w-4 h-4 rounded-full bg-white shadow transition-all ${
                                assistantPrefs.proactive ? 'left-7' : 'left-1'
                            }`} />
                        </button>
                    </div>
                </div>

                {/* — Оформление (docs/APPEARANCE.md) — */}
                <section id="appearance" className="mt-6 card-soft p-6">
                    <h2 className="text-lg font-extrabold text-gray-900 dark:text-white mb-5 flex items-center gap-2 transition-colors">
                        <Palette className="w-5 h-5 text-brand dark:text-brand-light" />
                        {t('appearance.title', { ns: 'common' })}
                    </h2>
                    <Suspense fallback={<div className="h-64" aria-busy="true" />}>
                        <AppearanceSettings />
                    </Suspense>
                </section>

                {/* — Мой Чубзик — */}
                <MascotSettings />

                <MyGroupSection />

                {/* — Danger zone — */}
                <div className="mt-6 bg-cardinal/5 border-2 border-cardinal/20 rounded-3xl p-6 transition-colors">
                    <h2 className="text-lg font-extrabold text-cardinal dark:text-red-400 mb-2 flex items-center gap-2 transition-colors">
                        <Trash2 className="w-5 h-5" />
                        {t('settingsPage.danger')}
                    </h2>
                    <p className="text-gray-500 dark:text-slate-400 text-sm mb-4 transition-colors">
                        {t('settingsPage.dangerText')}
                    </p>
                    <button className="btn-3d bg-cardinal/10 hover:bg-cardinal/20 border-cardinal/30 text-cardinal dark:text-red-400 text-sm px-5 py-2.5 focus-visible:ring-cardinal/40">
                        <Trash2 className="w-4 h-4" />
                        {t('settingsPage.delete')}
                    </button>
                </div>

            </div>
        </div>
    );
};

export default ProfileSettingsPage;