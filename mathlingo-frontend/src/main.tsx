// src/main.tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import App from "./App";
import { AuthProvider } from "./context/AuthContext";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./context/ThemeContext";
import { initI18n } from "./i18n/config";
import { LocaleProvider } from "./i18n/LocaleProvider";
import { readStoredLocale, resolveLocale } from "./i18n/locales";
import { CookieConsentProvider } from "./features/cookies/CookieConsent";
import { MascotPreferencesProvider } from "./features/mascot/MascotPreferences";
import { MascotJourneyProvider } from "./features/mascot/journey/MascotJourney";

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
                            <MascotPreferencesProvider>
                                <MascotJourneyProvider>
                                    <CookieConsentProvider>
                                        <ErrorBoundary>
                                            <App />
                                        </ErrorBoundary>
                                    </CookieConsentProvider>
                                </MascotJourneyProvider>
                            </MascotPreferencesProvider>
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
