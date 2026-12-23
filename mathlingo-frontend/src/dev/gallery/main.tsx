// src/dev/gallery/main.tsx — точка входа dev-галереи (gallery.html).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../index.css';
import { initI18n } from '../../i18n/config';
import Gallery from './Gallery';

if (!import.meta.env.DEV) throw new Error('Галерея Чубзика — только для разработки');

initI18n('ru').then(() => {
    createRoot(document.getElementById('root')!).render(<StrictMode><Gallery /></StrictMode>);
});
