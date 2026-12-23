// Контекст языка интерфейса; провайдер — LocaleProvider.tsx.
import { createContext, useContext } from 'react';
import type { Locale } from './locales';

export interface LocaleContextValue {
    locale: Locale;
    setLocale: (locale: Locale) => void;
}

export const LocaleContext = createContext<LocaleContextValue | undefined>(undefined);

export function useLocale(): LocaleContextValue {
    const ctx = useContext(LocaleContext);
    if (!ctx) throw new Error('useLocale must be used within a LocaleProvider');
    return ctx;
}
