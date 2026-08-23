// src/main.tsx (с инициализацией синхронизации)
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import App from "./App";
import { AuthProvider } from "./context/AuthContext";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./context/ThemeContext";
import { initUserDataSync } from "./utils/LocalUserStorage";

// Инициализируем синхронизацию данных пользователя между вкладками
initUserDataSync();

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        {/* ErrorBoundary был написан, но нигде не смонтирован: любая ошибка
            рендера роняла приложение в белый экран. Внутри роутера — чтобы на
            экране ошибки работала навигация. */}
        <BrowserRouter>
            <ThemeProvider>
                <AuthProvider>
                    <ErrorBoundary>
                        <App />
                    </ErrorBoundary>
                </AuthProvider>
            </ThemeProvider>
        </BrowserRouter>
    </StrictMode>
);