// src/main.tsx
import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import App from "./App";
import { AuthProvider } from "./context/AuthContext";
import { FeaturesProvider } from "./features/flags/FeaturesContext";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./context/ThemeContext";
import { initI18n } from "./i18n/config";
import { LocaleProvider } from "./i18n/LocaleProvider";
import { readStoredLocale, resolveLocale } from "./i18n/locales";
import { CookieConsentProvider } from "./features/cookies/CookieConsent";
import { MascotPreferencesProvider } from "./features/mascot/MascotPreferences";
import { MascotJourneyProvider } from "./features/mascot/journey/MascotJourney";
import { IS_ANDROID_APP } from "./platform";

// Android-клиент (docs/ANDROID_CLIENT.md): кнопка «Назад», внешние ссылки,
// состояние сети. IS_ANDROID_APP — константа сборки: в веб-бандле этой ветки
// (и @tauri-apps/*) нет.
const AndroidPlatformBridge = IS_ANDROID_APP
    ? lazy(() => import("./platform/android/AndroidPlatformBridge"))
    : null;

// Язык до ответа /api/me: сохранённый на устройстве → браузерный → русский.
// Язык аккаунта применит LocaleProvider, когда профиль загрузится.
const initialLocale = resolveLocale({
    stored: readStoredLocale(),
    browser: typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : [],
});

function render() {
    createRoot(document.getElementById("root")!).render(
        <StrictMode>
            {/* ErrorBoundary внутри роутера — чтобы на экране ошибки работала навигация. */}
            <BrowserRouter>
                <ThemeProvider>
                    <AuthProvider>
                        <LocaleProvider>
                            <FeaturesProvider>
                                <MascotPreferencesProvider>
                                    <MascotJourneyProvider>
                                        <CookieConsentProvider>
                                            <ErrorBoundary>
                                                <App />
                                                {AndroidPlatformBridge && (
                                                    <Suspense fallback={null}><AndroidPlatformBridge /></Suspense>
                                                )}
                                            </ErrorBoundary>
                                        </CookieConsentProvider>
                                    </MascotJourneyProvider>
                                </MascotPreferencesProvider>
                            </FeaturesProvider>
                        </LocaleProvider>
                    </AuthProvider>
                </ThemeProvider>
            </BrowserRouter>
        </StrictMode>
    );
}

// Рендерим после загрузки переводов выбранного языка, чтобы не мигал русский.
// Если чанк языка не загрузился (сеть), всё равно показываем интерфейс на русском.
initI18n(initialLocale).then(render, render);
