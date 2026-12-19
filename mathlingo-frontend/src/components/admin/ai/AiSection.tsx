// src/components/admin/ai/AiSection.tsx
//
// Раздел «Искусственный интеллект» (docs/AI_GATEWAY.md). Вкладки — вложенные
// маршруты /admin/ai/*, поэтому ссылку на вкладку можно открыть напрямую.
// Открытие страниц не делает платных запросов: проверки — только по кнопке.
import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getAdminRole } from '../../../utils/auth';

const TABS = [
    { path: 'overview', roles: null },
    { path: 'providers', roles: ['superadmin'] },
    { path: 'models', roles: null },
    { path: 'routing', roles: null },
    { path: 'prompts', roles: null },
    { path: 'content', roles: null },
    { path: 'testing', roles: ['superadmin'] },
    { path: 'usage', roles: ['superadmin'] },
    { path: 'logs', roles: ['superadmin'] },
] as const;

export default function AiSection() {
    const { t } = useTranslation('adminAi');
    const role = getAdminRole();
    const tabs = TABS.filter((tab) => tab.roles === null || (role && (tab.roles as readonly string[]).includes(role)));
    return (
        <div className="space-y-5 p-4 sm:p-6">
            <div>
                <h1 className="text-xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
                <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{t('subtitle')}</p>
            </div>
            <nav aria-label={t('tabsLabel')} className="-mx-1 flex gap-1 overflow-x-auto border-b border-gray-200 px-1 dark:border-gray-700">
                {tabs.map((tab) => (
                    <NavLink
                        key={tab.path}
                        to={tab.path}
                        className={({ isActive }) =>
                            `whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-t ${
                                isActive
                                    ? 'border-brand text-brand dark:text-brand-light'
                                    : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                            }`}
                    >
                        {t(`tabs.${tab.path}`)}
                    </NavLink>
                ))}
            </nav>
            <Outlet />
        </div>
    );
}
