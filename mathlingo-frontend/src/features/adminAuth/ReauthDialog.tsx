// src/features/adminAuth/ReauthDialog.tsx — окно «Подтвердите вход» для
// чувствительных действий. Монтируется в AdminLayout; запросы, получившие
// reauth_required, ждут его и повторяются (src/api/adminApi.ts).
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Btn, Modal, Notice, Field } from '../../components/admin/learning/ui';
import { inputCls } from '../../components/admin/learning/helpers';
import { adminSecurity } from '../../api/adminSecurityApi';
import { registerReauthHandler } from './reauth';

export default function ReauthDialog() {
    const { t } = useTranslation('adminPlatform');
    const [open, setOpen] = useState(false);
    const [needCode, setNeedCode] = useState(false);
    const [password, setPassword] = useState('');
    const [code, setCode] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const resolver = useRef<((ok: boolean) => void) | null>(null);

    useEffect(() => registerReauthHandler(() => new Promise<boolean>((resolve) => {
        resolver.current = resolve;
        setPassword(''); setCode(''); setError('');
        adminSecurity.status().then((s) => setNeedCode(s.enabled)).catch(() => setNeedCode(false));
        setOpen(true);
    })), []);

    const finish = (ok: boolean) => {
        setOpen(false);
        setPassword(''); setCode('');
        resolver.current?.(ok);
        resolver.current = null;
    };

    const submit = async (e?: React.FormEvent) => {
        e?.preventDefault();
        setBusy(true);
        setError('');
        try {
            await adminSecurity.reauth(needCode ? { password, code } : { password });
            finish(true);
        } catch (err) {
            const status = (err as { response?: { status?: number } }).response?.status;
            setError(status === 429 ? t('reauth.rateLimited') : t('reauth.invalid'));
        } finally {
            setBusy(false);
        }
    };

    if (!open) return null;
    return (
        <Modal title={t('reauth.title')} onClose={() => finish(false)}
               footer={<>
                   <Btn onClick={() => finish(false)}>{t('reauth.cancel')}</Btn>
                   <Btn variant="primary" disabled={busy || !password || (needCode && code.length < 6)} onClick={() => void submit()}>{t('reauth.confirm')}</Btn>
               </>}>
            <form onSubmit={submit} className="space-y-3" data-testid="reauth-dialog">
                <p className="text-sm text-gray-600 dark:text-gray-300">{t('reauth.body', { withCode: needCode ? t('reauth.withCode') : '' })}</p>
                {error && <Notice tone="bad">{error}</Notice>}
                <Field label={t('reauth.password')}>{(id) => (
                    <input id={id} type="password" autoComplete="current-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} />
                )}</Field>
                {needCode && <Field label={t('reauth.code')}>{(id) => (
                    <input id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={7} className={inputCls} value={code} onChange={(e) => setCode(e.target.value)} />
                )}</Field>}
                <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
            </form>
        </Modal>
    );
}
