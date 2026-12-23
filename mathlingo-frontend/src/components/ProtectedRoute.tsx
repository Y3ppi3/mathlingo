// src/components/ProtectedRoute.tsx
import { JSX } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from '../context/AuthContext';
import { useTranslation } from "react-i18next";

function ProtectedRoute({ children }: { children: JSX.Element }) {
    const { isAuthenticated } = useAuth();
    const { t } = useTranslation();

    if (isAuthenticated === null) {
        return <p className="text-center mt-4">{t("loading")}</p>;
    }

    return isAuthenticated ? children : <Navigate to="/login" />;
}

export default ProtectedRoute;