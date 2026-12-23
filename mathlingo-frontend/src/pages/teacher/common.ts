// Общее для кабинетов преподавателя и вуза: стили и загрузка с разбором отказов.
import { useCallback, useEffect, useState } from 'react';
import { errorInfo } from '../../api/teacherApi';

export const CARD = 'rounded-3xl border-2 border-gray-100 bg-white p-5 dark:border-slate-700 dark:bg-slate-800';
export const FIELD = 'min-h-11 w-full min-w-0 rounded-2xl border-2 border-gray-200 bg-white px-3 text-gray-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white';
export const PRIMARY = 'btn-3d min-h-11 bg-brand hover:bg-brand-dark border-brand-deep px-4 text-white disabled:opacity-50';
export const QUIET = 'min-h-11 rounded-2xl border-2 border-gray-200 px-3 text-sm font-bold text-gray-700 hover:border-brand disabled:opacity-50 dark:border-slate-600 dark:text-gray-200';

export type Loaded<T> =
    | { status: 'loading' } | { status: 'ready'; data: T }
    | { status: 'disabled' | 'forbidden' | 'missing' | 'error' };

export function useLoad<T>(load: () => Promise<T>): [Loaded<T>, (data: T) => void, () => void] {
    const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let alive = true;
        setState({ status: 'loading' });
        load().then((data) => { if (alive) setState({ status: 'ready', data }); })
            .catch((error: unknown) => {
                if (!alive) return;
                const { status, code } = errorInfo(error);
                setState({ status: code === 'feature_disabled' ? 'disabled' : status === 403 ? 'forbidden' : status === 404 ? 'missing' : 'error' });
            });
        return () => { alive = false; };
    }, [load, attempt]);
    const set = useCallback((data: T) => setState({ status: 'ready', data }), []);
    const retry = useCallback(() => setAttempt((n) => n + 1), []);
    return [state, set, retry];
}

