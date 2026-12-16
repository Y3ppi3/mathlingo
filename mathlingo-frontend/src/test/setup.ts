// Общая настройка vitest: i18next с русскими ресурсами (язык по умолчанию),
// чтобы компоненты с useTranslation рендерили реальные тексты.
import { initI18n } from '../i18n/config';

await initI18n('ru');
