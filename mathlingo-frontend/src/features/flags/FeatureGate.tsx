// src/features/flags/FeatureGate.tsx — раздел, выключенный флагом: понятное
// сообщение вместо пустой страницы или ошибки загрузки. Сервер всё равно
// отвечает 404 feature_disabled на запросы к выключенной функции.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useFeatures, type FeatureKey } from './FeaturesContext';

export function FeatureUnavailable() {
    const { t } = useTranslation('studentPlatform');
    return (
        <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-4 px-4 pt-24 text-center" data-testid="feature-unavailable">
            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white">{t('feature.title')}</h1>
            <p className="text-gray-600 dark:text-gray-300">{t('feature.body')}</p>
            <Link to="/" className="btn-3d bg-brand px-5 py-2.5 text-white">{t('feature.home')}</Link>
        </main>
    );
}

export default function FeatureGate({ feature, children }: { feature: FeatureKey; children: ReactNode }) {
    const { isOn } = useFeatures();
    return isOn(feature) ? <>{children}</> : <FeatureUnavailable />;
}
