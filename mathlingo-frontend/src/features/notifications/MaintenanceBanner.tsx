// src/features/notifications/MaintenanceBanner.tsx — баннер режима
// обслуживания. Появляется, когда API ответил 503 с code=maintenance.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAINTENANCE_EVENT } from '../../api/events';

export default function MaintenanceBanner() {
    const { t } = useTranslation('studentPlatform');
    const [on, setOn] = useState(false);
    useEffect(() => {
        const show = () => setOn(true);
        window.addEventListener(MAINTENANCE_EVENT, show);
        return () => window.removeEventListener(MAINTENANCE_EVENT, show);
    }, []);
    if (!on) return null;
    return (
        <div role="status" data-testid="maintenance-banner"
            className="fixed inset-x-0 top-16 z-40 mx-auto w-fit max-w-[calc(100vw-2rem)] rounded-2xl border-2 border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 shadow dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
            {t('maintenance.text')}
            <button type="button" onClick={() => window.location.reload()} className="ml-3 underline">{t('maintenance.retry')}</button>
        </div>
    );
}
