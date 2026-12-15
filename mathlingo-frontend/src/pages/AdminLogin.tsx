// src/pages/AdminLogin.tsx
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { adminLogin } from '../utils/auth';

const AdminLogin = () => {
    const [email, setEmail]       = useState('');
    const [password, setPassword] = useState('');
    const [error, setError]       = useState('');
    const [loading, setLoading]   = useState(false);
    const navigate = useNavigate();

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setLoading(true);
        try {
            await adminLogin(email, password);
            navigate('/admin/dashboard');
        } catch {
            setError('Неверная почта или пароль');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 flex items-center justify-center bg-gray-50 dark:bg-gray-900 transition-colors px-4">
            <div className="w-full max-w-md">

                {/* Логотип */}
                <div className="text-center mb-8">
                    <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl brand-gradient mb-4 shadow-lg">
                        <svg className="w-7 h-7 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                        </svg>
                    </div>
                    <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white transition-colors">
                        Панель администратора
                    </h1>
                    <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 transition-colors">
                        MathLingo · Доступ ограничен
                    </p>
                </div>

                {/* Карточка */}
                <div className="card-soft p-8">

                    {/* Ошибка */}
                    {error && (
                        <div className="mb-5 flex items-center gap-2.5 px-4 py-3 bg-cardinal/10 border-2 border-cardinal/30 rounded-2xl transition-colors">
                            <svg className="w-4 h-4 text-cardinal flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            <span className="text-sm font-bold text-cardinal transition-colors">{error}</span>
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="space-y-5">
                        {/* Email */}
                        <div>
                            <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1.5 transition-colors">
                                Email
                            </label>
                            <input
                                type="email"
                                placeholder="admin@mathlingo.ru"
                                value={email}
                                onChange={e => setEmail(e.target.value)}
                                required
                                className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-gray-700 border-2 border-gray-200 dark:border-gray-600 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 rounded-2xl text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                            />
                        </div>

                        {/* Пароль */}
                        <div>
                            <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1.5 transition-colors">
                                Пароль
                            </label>
                            <input
                                type="password"
                                placeholder="••••••••"
                                value={password}
                                onChange={e => setPassword(e.target.value)}
                                required
                                className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-gray-700 border-2 border-gray-200 dark:border-gray-600 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 rounded-2xl text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                            />
                        </div>

                        {/* Кнопка */}
                        <button
                            type="submit"
                            disabled={loading}
                            className="btn-3d w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 disabled:opacity-60 disabled:cursor-not-allowed focus-visible:ring-brand-light flex items-center justify-center gap-2"
                        >
                            {loading && (
                                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            )}
                            {loading ? 'Вход...' : 'Войти'}
                        </button>
                    </form>
                </div>

                {/* Подпись */}
                <p className="text-center text-xs text-gray-500 dark:text-gray-400 mt-6 transition-colors">
                    Только для авторизованных сотрудников
                </p>
            </div>
        </div>
    );
};

export default AdminLogin;