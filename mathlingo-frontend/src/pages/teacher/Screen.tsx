// Оболочка кабинета: загрузка, отказ по роли, отсутствие объекта и повтор.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FeatureUnavailable } from '../../features/flags/FeatureGate';
import { CARD, QUIET, type Loaded } from './common';

export default function Screen<T>({ state, retry, children }: { state: Loaded<T>; retry: () => void; children: (data: T) => ReactNode }) {
    const { t } = useTranslation('studentPlatform');
    if (state.status === 'disabled') return <FeatureUnavailable />;
    return (
        <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-12 pt-24 text-gray-900 dark:text-white">
            {state.status === 'loading' && <p role="status" className="text-gray-500 dark:text-gray-400">{t('teacher.loading')}</p>}
            {state.status === 'forbidden' && <p className={CARD} data-testid="role-forbidden">{t('teacher.forbidden')}</p>}
            {state.status === 'missing' && <p className={CARD} data-testid="role-missing">{t('teacher.missing')}</p>}
            {state.status === 'error' && (
                <div className={`${CARD} space-y-3`}>
                    <p>{t('teacher.error')}</p>
                    <button type="button" className={QUIET} onClick={retry}>{t('teacher.retry')}</button>
                </div>
            )}
            {state.status === 'ready' && children(state.data)}
        </div>
    );
}
