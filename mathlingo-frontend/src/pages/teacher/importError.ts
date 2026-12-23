import { errorInfo } from '../../api/teacherApi';

/** Ключ перевода для отказа загрузки списка. */
export function importErrorKey(error: unknown) {
    const { code, status } = errorInfo(error);
    if (code === 'no_addresses') return 'roster.noAddresses';
    if (code === 'too_many') return 'roster.tooMany';
    if (code === 'subscription_required') return 'tariffs.required';
    return status === 429 ? 'teacher.emailLimit' : 'teacher.error';
}
