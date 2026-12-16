// Контекст решения о cookie; провайдер — CookieConsent.tsx.
import { createContext, useContext } from 'react';
import type { ConsentCategories, ConsentRecord } from './consent';

export interface CookieConsentValue {
    consent: ConsentRecord | null;
    save: (categories: ConsentCategories) => void;
    acceptAll: () => void;
    rejectOptional: () => void;
    openSettings: () => void;
}

export const CookieConsentContext = createContext<CookieConsentValue | undefined>(undefined);

export function useCookieConsent(): CookieConsentValue {
    const ctx = useContext(CookieConsentContext);
    if (!ctx) throw new Error('useCookieConsent must be used within a CookieConsentProvider');
    return ctx;
}
