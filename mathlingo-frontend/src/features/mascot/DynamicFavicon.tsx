// src/features/mascot/DynamicFavicon.tsx
//
// Персональный favicon: голова Чубзика в выбранных палитре и стиле.
//
// SVG берём у смонтированного здесь же статичного <Chubzik form="icon" still>
// (тот же рендерер, никакой генерации из пользовательских строк: палитра и
// стиль — id из закрытого каталога) и ставим как data:-URL. CSP уже разрешает
// img-src data: — политика не ослабляется, object URL не создаются.
//
// Классический вид (гость, выход, аккаунт без выбора) — исходный
// /favicon.svg из index.html. PNG-запасной и apple-touch-icon статичны;
// закреплённые вкладки, ярлыки ОС и кеш некоторых браузеров могут
// показывать статичную иконку — см. docs/BRAND_IDENTITY.md.
import { useEffect, useLayoutEffect, useRef } from 'react';
import Chubzik from '../../components/mascot/Chubzik';
import type { MascotAppearance } from './appearanceContext';

const SELECTOR = 'link[rel~="icon"][type="image/svg+xml"]';

export default function DynamicFavicon({ appearance }: { appearance: MascotAppearance }) {
    const ref = useRef<SVGSVGElement | null>(null);
    const original = useRef<string | null>(null);
    const personal = appearance.palette !== 'classic' || appearance.style !== 'classic';

    useLayoutEffect(() => {
        const link = document.head.querySelector<HTMLLinkElement>(SELECTOR);
        if (!link) return;
        if (original.current === null) original.current = link.getAttribute('href');
        if (!personal || !ref.current) {
            if (original.current !== null) link.setAttribute('href', original.current);
            return;
        }
        // outerHTML встроенного SVG не содержит xmlns, а без него отдельный
        // SVG-документ (data:-URL) не отрисуется как картинка.
        let markup = ref.current.outerHTML;
        if (!markup.includes('xmlns=')) markup = markup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
        link.setAttribute('href', `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`);
    }, [personal, appearance.palette, appearance.style]);

    // При размонтировании (например, в тестах) возвращаем исходную иконку.
    useEffect(() => () => {
        const link = document.head.querySelector<HTMLLinkElement>(SELECTOR);
        if (link && original.current !== null) link.setAttribute('href', original.current);
    }, []);

    if (!personal) return null;
    return (
        <div hidden aria-hidden="true" data-testid="favicon-source">
            <Chubzik ref={ref} form="icon" still decorative size={64}
                palette={appearance.palette} style={appearance.style} />
        </div>
    );
}
