// src/pages/AdminLogin.tsx — вход сотрудника: пароль, затем (если включена MFA)
// код из приложения-аутентификатора или одноразовый код восстановления
// (docs/ADMIN_MFA.md).
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminLogin, adminLoginMfa, AdminLoginError } from '../utils/auth';

const inputCls = 'w-full px-3.5 py-2.5 bg-gray-50 dark:bg-gray-700 border-2 border-gray-200 dark:border-gray-600 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 rounded-2xl text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors';
const labelCls = 'block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1.5 transition-colors';

const AdminLogin = () => {
    const { t } = useTranslation('adminPlatform');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [step, setStep] = useState<'password' | 'mfa'>('password');
    const [useRecovery, setUseRecovery] = useState(false);
    const [code, setCode] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const navigate = useNavigate();

    const fail = (e: unknown) => {
        const c = e instanceof AdminLoginError ? e.code : 'invalid';
        if (c === 'mfa_expired') { setStep('password'); setCode(''); setPassword(''); }
        setError(t(`login.errors.${c}`));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setLoading(true);
        try {
            if (step === 'password') {
                const r = await adminLogin(email, password);
                if ('mfaRequired' in r) { setStep('mfa'); setCode(''); return; }
            } else {
                await adminLoginMfa(useRecovery ? { recovery_code: code } : { code });
            }
            navigate('/admin/dashboard');
        } catch (err) {
            fail(err);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 flex items-center justify-center bg-gray-50 dark:bg-gray-900 transition-colors px-4">
            <div className="w-full max-w-md">
                <div className="text-center mb-8">
                    <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl brand-gradient mb-4 shadow-lg">
                        <svg className="w-7 h-7 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                        </svg>
                    </div>
                    <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white transition-colors">{t('login.title')}</h1>
                    <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 transition-colors">{t('login.subtitle')}</p>
                </div>

                <div className="card-soft p-8">
                    {error && (
                        <div role="alert" className="mb-5 flex items-center gap-2.5 px-4 py-3 bg-cardinal/10 border-2 border-cardinal/30 rounded-2xl transition-colors">
                            <svg className="w-4 h-4 text-cardinal flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            <span className="text-sm font-bold text-cardinal transition-colors">{error}</span>
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="space-y-5">
                        {step === 'password' ? (
                            <>
                                <div>
                                    <label htmlFor="admin-email" className={labelCls}>{t('login.email')}</label>
                                    <input id="admin-email" type="email" autoComplete="username" placeholder="admin@mathlingo.ru"
                                           value={email} onChange={(e) => setEmail(e.target.value)} required className={inputCls} />
                                </div>
                                <div>
                                    <label htmlFor="admin-password" className={labelCls}>{t('login.password')}</label>
                                    <input id="admin-password" type="password" autoComplete="current-password" placeholder="••••••••"
                                           value={password} onChange={(e) => setPassword(e.target.value)} required className={inputCls} />
                                </div>
                            </>
                        ) : (
                            <div data-testid="admin-mfa-step">
                                <p className="mb-4 text-sm text-gray-600 dark:text-gray-300">
                                    {useRecovery ? t('login.recoveryHint') : t('login.mfaHint')}
                                </p>
                                <label htmlFor="admin-mfa-code" className={labelCls}>
                                    {useRecovery ? t('login.recoveryCode') : t('login.mfaCode')}
                                </label>
                                <input id="admin-mfa-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value)}
                                       autoComplete="one-time-code"
                                       inputMode={useRecovery ? 'text' : 'numeric'} pattern={useRecovery ? undefined : '[0-9 ]{6,7}'}
                                       maxLength={useRecovery ? 24 : 7} placeholder={useRecovery ? 'abcde-fghjk' : '123456'}
                                       className={`${inputCls} tracking-widest`} />
                                <button type="button" onClick={() => { setUseRecovery(!useRecovery); setCode(''); setError(''); }}
                                        className="mt-3 text-xs font-semibold text-brand hover:underline">
                                    {useRecovery ? t('login.useApp') : t('login.useRecovery')}
                                </button>
                            </div>
                        )}

                        <button type="submit" disabled={loading}
                                className="btn-3d w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 disabled:opacity-60 disabled:cursor-not-allowed focus-visible:ring-brand-light flex items-center justify-center gap-2">
                            {loading && <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" aria-hidden="true" />}
                            {loading ? t('login.submitting') : step === 'password' ? t('login.submit') : t('login.confirm')}
                        </button>
                        {step === 'mfa' && (
                            <button type="button" onClick={() => { setStep('password'); setCode(''); setError(''); }}
                                    className="w-full text-center text-xs text-gray-500 hover:underline dark:text-gray-400">
                                {t('login.back')}
                            </button>
                        )}
                    </form>
                </div>

                <p className="text-center text-xs text-gray-500 dark:text-gray-400 mt-6 transition-colors">{t('login.footer')}</p>
            </div>
        </div>
    );
};

export default AdminLogin;
