// src/context/ThemeContext.tsx — совместимость: светлая/тёмная тема теперь часть
// системы оформления (src/appearance, docs/APPEARANCE.md). useTheme() отдаёт то,
// что видно сейчас, и переключает явную схему.
import { useAppearance } from '../appearance/context';

export const useTheme = () => {
    const { resolved, setAppearance } = useAppearance();
    return {
        theme: resolved,
        toggleTheme: () => setAppearance({ scheme: resolved === 'dark' ? 'light' : 'dark' }),
    };
};
