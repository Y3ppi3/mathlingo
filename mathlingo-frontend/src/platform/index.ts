// src/platform/index.ts
//
// Платформенный слой: где фронтенд работает — в браузере или в Android-клиенте
// (Tauri 2, docs/ANDROID_CLIENT.md). Всё остальное приложение общее.
//
// Константа времени сборки, а не проверка window.__TAURI_INTERNALS__: в
// веб-сборке она равна false, и нативный код вместе с @tauri-apps/* вырезается
// из бандла (веб-бандл не растёт и не меняет поведения).
export const IS_ANDROID_APP = import.meta.env.VITE_PLATFORM === 'android';
