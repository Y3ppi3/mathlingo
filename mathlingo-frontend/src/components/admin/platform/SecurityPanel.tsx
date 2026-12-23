// src/components/admin/platform/SecurityPanel.tsx — «Безопасность входа»:
// включение TOTP-MFA, коды восстановления, выключение (docs/ADMIN_MFA.md).
// Доступно любой роли сотрудника — каждый настраивает свою учётную запись.
// Секрет и коды восстановления живут только в состоянии этой страницы.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminSecurity } from '../../../api/adminSecurityApi';
import { errorText } from '../../../api/learningAdminApi';
import { Badge, Btn, Field, LoadError, Loading, Notice, PageHeader, Section } from '../learning/ui';
import { inputCls, useFormatDate } from '../learning/helpers';
import { useLoad } from '../ai/useLoad';

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
    const { t } = useTranslation('adminPlatform');
    const [copied, setCopied] = useState(false);
    const text = codes.join('\n');
    const download = () => {
        const url = URL.createObjectURL(new Blob([`MathLingo — ${t('security.codesTitle')}\n\n${text}\n`], { type: 'text/plain' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'mathlingo-recovery-codes.txt';
        a.click();
        URL.revokeObjectURL(url);
    };
    return (
        <Section title={t('security.codesTitle')}>
            <Notice tone="warn">{t('security.codesBody')}</Notice>
            <ul className="grid grid-cols-2 gap-2 font-mono text-sm sm:grid-cols-5" data-testid="recovery-codes">
                {codes.map((c) => <li key={c} className="rounded-lg bg-gray-100 px-2 py-1 text-center text-gray-900 dark:bg-gray-700 dark:text-gray-100">{c}</li>)}
            </ul>
            <div className="flex flex-wrap gap-2">
                <Btn onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true)); }}>
                    {copied ? t('security.copied') : t('security.copy')}
                </Btn>
                <Btn onClick={download}>{t('security.download')}</Btn>
                <Btn variant="primary" onClick={onDone}>{t('security.saved')}</Btn>
            </div>
        </Section>
    );
}

export default function SecurityPanel() {
    const { t } = useTranslation('adminPlatform');
    const fmt = useFormatDate();
    const { data, error, loading, reload } = useLoad(() => adminSecurity.status());
    const [setup, setSetup] = useState<{ secret: string; otpauth_uri: string } | null>(null);
    const [codes, setCodes] = useState<string[] | null>(null);
    const [code, setCode] = useState('');
    const [password, setPassword] = useState('');
    const [mode, setMode] = useState<'none' | 'regenerate' | 'disable'>('none');
    const [flash, setFlash] = useState<{ tone: 'bad' | 'good'; text: string } | null>(null);
    const [busy, setBusy] = useState(false);

    const run = async (fn: () => Promise<void>) => {
        setBusy(true);
        setFlash(null);
        try { await fn(); } catch (e) { setFlash({ tone: 'bad', text: errorText(e, t('common.actionFailed')) }); } finally { setBusy(false); }
    };

    if (loading && !data) return <Loading />;
    if (error || !data) return <LoadError message={error || t('common.loadFailed')} onRetry={reload} />;

    return (
        <div className="space-y-6 p-4 sm:p-6" data-testid="security-panel">
            <PageHeader title={t('security.title')} subtitle={t('security.subtitle')} />
            {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
            {data.required && !data.enabled && <Notice tone="warn">{t('security.required')}</Notice>}
            {!data.available && !data.enabled && <Notice tone="bad">{t('security.unavailable')}</Notice>}

            {codes ? <RecoveryCodes codes={codes} onDone={() => { setCodes(null); reload(); }} /> : (
                <Section title="TOTP">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                        <Badge tone={data.enabled ? 'good' : 'neutral'}>{data.enabled ? t('security.statusOn') : t('security.statusOff')}</Badge>
                        {data.enabled && data.enabled_at && <span className="text-gray-600 dark:text-gray-300">{t('security.enabledAt', { date: fmt(data.enabled_at, true) })}</span>}
                        {data.enabled && <span className="text-gray-600 dark:text-gray-300">· {t('security.remaining', { n: data.recovery_remaining })}</span>}
                    </div>

                    {!data.enabled && !setup && (
                        <Btn variant="primary" disabled={busy || !data.available}
                             onClick={() => void run(async () => { setSetup(await adminSecurity.setup()); setCode(''); })}>
                            {t('security.start')}
                        </Btn>
                    )}

                    {!data.enabled && setup && (
                        <div className="space-y-3" data-testid="mfa-setup">
                            <p className="text-sm text-gray-700 dark:text-gray-300">{t('security.step1')}</p>
                            <div className="flex flex-wrap items-center gap-3">
                                <a href={setup.otpauth_uri} className="text-sm font-semibold text-brand hover:underline">{t('security.openLink')}</a>
                                <span className="text-xs text-gray-500 dark:text-gray-400">{t('security.key')}:</span>
                                <code className="select-all break-all rounded bg-gray-100 px-2 py-1 text-sm tracking-wider text-gray-900 dark:bg-gray-700 dark:text-gray-100" data-testid="mfa-secret">
                                    {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
                                </code>
                            </div>
                            <p className="text-sm text-gray-700 dark:text-gray-300">{t('security.step2')}</p>
                            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => {
                                const r = await adminSecurity.enable(code);
                                setSetup(null); setCode(''); setCodes(r.recovery_codes);
                            }); }}>
                                <Field label={t('security.code')}>{(id) => (
                                    <input id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={7} className={`${inputCls} w-36`} value={code} onChange={(e) => setCode(e.target.value)} />
                                )}</Field>
                                <Btn type="submit" variant="primary" disabled={busy || code.replace(/\s/g, '').length !== 6}>{t('security.confirm')}</Btn>
                            </form>
                        </div>
                    )}

                    {data.enabled && mode === 'none' && (
                        <div className="flex flex-wrap gap-2">
                            <Btn onClick={() => { setMode('regenerate'); setCode(''); }}>{t('security.regenerate')}</Btn>
                            {!data.required && <Btn variant="danger" onClick={() => { setMode('disable'); setCode(''); setPassword(''); }}>{t('security.disable')}</Btn>}
                        </div>
                    )}

                    {data.enabled && mode !== 'none' && (
                        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => {
                            if (mode === 'regenerate') {
                                const r = await adminSecurity.regenerate(code);
                                setCodes(r.recovery_codes);
                            } else {
                                const isRecovery = /[a-z]/i.test(code);
                                await adminSecurity.disable(isRecovery ? { password, recovery_code: code } : { password, code });
                                setFlash({ tone: 'good', text: t('security.done') });
                            }
                            setMode('none'); setCode(''); setPassword(''); reload();
                        }); }}>
                            <p className="text-sm text-gray-600 dark:text-gray-300">{mode === 'regenerate' ? t('security.regenerateHint') : t('security.disableHint')}</p>
                            {mode === 'disable' && <Field label={t('reauth.password')}>{(id) => (
                                <input id={id} type="password" autoComplete="current-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} />
                            )}</Field>}
                            <Field label={t('security.code')}>{(id) => (
                                <input id={id} autoComplete="one-time-code" maxLength={24} className={`${inputCls} w-48`} value={code} onChange={(e) => setCode(e.target.value)} />
                            )}</Field>
                            <div className="flex gap-2">
                                <Btn onClick={() => setMode('none')}>{t('common.cancel')}</Btn>
                                <Btn type="submit" variant={mode === 'disable' ? 'danger' : 'primary'} disabled={busy || !code || (mode === 'disable' && !password)}>
                                    {mode === 'disable' ? t('security.disableConfirm') : t('security.confirm')}
                                </Btn>
                            </div>
                        </form>
                    )}
                    <p className="text-xs text-gray-500 dark:text-gray-400">{t('security.sessionsNote')} {t('security.lost')}</p>
                </Section>
            )}
        </div>
    );
}
