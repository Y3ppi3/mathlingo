// src/components/admin/learning/OverviewPage.tsx — «Обзор»: сначала то, что
// требует действия по обучению, затем прежняя сводка по контенту и качеству.
import { useTranslation } from 'react-i18next';
import AdminOverviewPanel from '../AdminOverviewPanel';
import LearningOverview from './LearningOverview';
import { PageHeader } from './ui';

const OverviewPage = () => {
    const { t } = useTranslation('adminLearning');
    return (
        <div>
            <div className="space-y-5 p-4 sm:p-6">
                <PageHeader title={t('nav.overview')} subtitle={t('overview.subtitle')} />
                <LearningOverview />
            </div>
            <div className="border-t border-gray-200 dark:border-gray-700"><AdminOverviewPanel /></div>
        </div>
    );
};

export default OverviewPage;
