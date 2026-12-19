// Типобезопасные ключи: русские ресурсы — эталон. Опечатка в t('...') или
// несуществующий ключ — ошибка компиляции tsc.
import 'i18next';
import type common from './locales/ru/common.json';
import type navigation from './locales/ru/navigation.json';
import type auth from './locales/ru/auth.json';
import type landing from './locales/ru/landing.json';
import type dashboard from './locales/ru/dashboard.json';
import type profile from './locales/ru/profile.json';
import type exam from './locales/ru/exam.json';
import type cookies from './locales/ru/cookies.json';
import type mascot from './locales/ru/mascot.json';
import type assistant from './locales/ru/assistant.json';
import type errors from './locales/ru/errors.json';
import type learning from './locales/ru/learning.json';
import type adminLearning from './locales/ru/adminLearning.json';
import type adminAi from './locales/ru/adminAi.json';
import type adminPlatform from './locales/ru/adminPlatform.json';
import type studentPlatform from './locales/ru/studentPlatform.json';

declare module 'i18next' {
    interface CustomTypeOptions {
        defaultNS: 'common';
        resources: {
            common: typeof common;
            navigation: typeof navigation;
            auth: typeof auth;
            landing: typeof landing;
            dashboard: typeof dashboard;
            profile: typeof profile;
            exam: typeof exam;
            cookies: typeof cookies;
            mascot: typeof mascot;
            assistant: typeof assistant;
            errors: typeof errors;
            learning: typeof learning;
            adminLearning: typeof adminLearning;
            adminAi: typeof adminAi;
            adminPlatform: typeof adminPlatform;
            studentPlatform: typeof studentPlatform;
        };
    }
}
