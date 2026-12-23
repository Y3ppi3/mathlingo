// Приглашения письмом. Показывается, только когда на сервере настроен SMTP.
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { emailInvites, errorInfo, type GroupDetail } from '../../api/teacherApi';
import { FIELD, QUIET } from './common';

export default function EmailInvites({ groupId, onSent }: { groupId: number; onSent: (group: GroupDetail) => void }) {
    const { t } = useTranslation('studentPlatform');
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<{ sent: number; failed: string[] } | null>(null);
    const [error, setError] = useState('');
    const emails = text.split(/[\s,;]+/).filter(Boolean);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        setResult(null);
        try {
            const answer = await emailInvites(groupId, emails);
            setResult({ sent: answer.sent.length, failed: answer.failed });
            // Неотправленные адреса остаются в поле, чтобы не набирать заново.
            setText(answer.failed.join('\n'));
            onSent(answer.group);
        } catch (err) {
            const { status, code } = errorInfo(err);
            setError(t(code === 'subscription_required' ? 'tariffs.required' : status === 429 ? 'teacher.emailLimit' : status === 422 ? 'teacher.emailInvalid' : 'teacher.error'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <form onSubmit={submit} className="space-y-2 border-t border-gray-100 pt-3 dark:border-slate-700">
            <label className="block text-sm font-bold">
                {t('teacher.emailLabel')}
                <textarea className={`${FIELD} mt-1 py-2 font-normal`} rows={3} value={text} data-testid="invite-emails"
                    onChange={(e) => setText(e.target.value)} />
            </label>
            <button type="submit" className={QUIET} disabled={busy || emails.length === 0 || emails.length > 20}>
                {busy ? t('teacher.emailSending') : t('teacher.emailSend')}
            </button>
            {emails.length > 20 && <p className="text-sm text-amber-700 dark:text-amber-300">{t('teacher.emailMany')}</p>}
            {error && <p role="alert" className="text-sm text-cardinal dark:text-red-400">{error}</p>}
            {result && (
                <p role="status" className="break-words text-sm" data-testid="email-result">
                    {t('teacher.emailSent', { n: result.sent })}
                    {result.failed.length > 0 && ` ${t('teacher.emailFailed', { list: result.failed.join(', ') })}`}
                </p>
            )}
        </form>
    );
}
