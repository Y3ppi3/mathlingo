// src/components/layout/SiteFooter.tsx
//
// Общий футер публичных и учебных страниц: выбор языка (доступен и гостю,
// и вошедшему) и ссылка «Настройки cookie», через которую можно изменить
// или отозвать согласие в любой момент.
import { useTranslation } from 'react-i18next';
import LanguageSelect from '../i18n/LanguageSelect';
import { useCookieConsent } from '../../features/cookies/consentContext';
import Wordmark from '../brand/Wordmark';

export default function SiteFooter() {
    const { t } = useTranslation();
    const { openSettings } = useCookieConsent();
    return (
        <footer className="border-t-2 border-gray-100 dark:border-slate-800 bg-white dark:bg-gray-900 transition-colors" data-testid="site-footer">
            <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-6 py-6 sm:flex-row sm:justify-between">
                <div className="text-center sm:text-left">
                    <div className="flex items-center justify-center gap-2 sm:justify-start">
                        <Wordmark className="text-lg pb-1" />
                    </div>
                    <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">{t('footer.tagline')}</p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-4">
                    <LanguageSelect testId="footer-language" />
                    <button
                        type="button"
                        onClick={openSettings}
                        data-testid="footer-cookie-settings"
                        className="text-sm font-bold text-gray-500 underline-offset-4 hover:text-brand hover:underline dark:text-slate-400 dark:hover:text-brand-light"
                    >
                        {t('footer.cookieSettings')}
                    </button>
                </div>
            </div>
        </footer>
    );
}
