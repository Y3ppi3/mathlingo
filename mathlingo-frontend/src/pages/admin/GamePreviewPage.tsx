// src/pages/admin/GamePreviewPage.tsx
//
// Предпросмотр игры администратором: тот же компонент, что открывает ученик
// (routes.tsx → internalGame), но внутри «режима предпросмотра»:
//   * флаг включается до первого рендера игры (инициализатор useState), а
//     не в эффекте — эффекты детей выполняются раньше эффектов родителя, и
//     первые запросы игры ушли бы на сервер как обычно;
//   * все запросы игры обслуживает previewAdapter: прогресс, телеметрия,
//     сохранения, попытки и назначения не записываются;
//   * флаг снимается макрозадачей после размонтирования — запросы, выпущенные
//     при закрытии игры, тоже остаются в предпросмотре.
import { ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { enterPreviewMode } from '../../games/learningContext';

export const PreviewScope = ({ children }: { children: ReactNode }) => {
    const [leave] = useState(() => enterPreviewMode());
    useEffect(() => () => { setTimeout(leave, 0); }, [leave]);
    return <>{children}</>;
};

const GamePreviewPage = ({ children }: { children: ReactNode }) => {
    const { t } = useTranslation('adminLearning');
    return (
        <PreviewScope>
            <div className="fixed inset-x-0 top-0 z-[300] flex items-center justify-between gap-3 bg-amber-100 px-4 py-2 text-sm text-amber-900 dark:bg-amber-500/20 dark:text-amber-100" role="status" data-preview-banner>
                <span className="font-semibold">{t('preview.banner')}</span>
                <Link to="/admin/catalog" className="font-bold underline">{t('preview.close')}</Link>
            </div>
            {children}
        </PreviewScope>
    );
};

export default GamePreviewPage;
