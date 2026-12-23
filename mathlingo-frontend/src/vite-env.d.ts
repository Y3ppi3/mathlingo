/// <reference types="vite/client" />

interface ImportMetaEnv {
    /** Базовый адрес бэкенда (src/config/apiBase.ts). */
    readonly VITE_API_URL?: string;
    /** 'android' — сборка Android-клиента (.env.android, src/platform). */
    readonly VITE_PLATFORM?: string;
}
