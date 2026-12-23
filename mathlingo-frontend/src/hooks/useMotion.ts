// src/hooks/useMotion.ts
//
// Помощники для анимаций: «уменьшить движение» (система или профиль) и
// однократное появление элемента в области видимости.
import { useEffect, useState } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

// «Уменьшить движение» из профиля (docs/APPEARANCE.md) — класс на <html>.
const PROFILE_CLASS = 'ml-reduce-motion';

function current(): boolean {
    if (typeof window === 'undefined') return false;
    const os = typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches;
    return os || document.documentElement.classList.contains(PROFILE_CLASS);
}

/** Системная настройка или выбор в профиле. */
export function useReducedMotion(): boolean {
    const [reduced, setReduced] = useState(current);
    useEffect(() => {
        const onChange = () => setReduced(current());
        const mq = typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null;
        mq?.addEventListener?.('change', onChange);
        const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(onChange) : null;
        mo?.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => { mq?.removeEventListener?.('change', onChange); mo?.disconnect(); };
    }, []);
    return reduced;
}

/** true с момента, когда элемент впервые появился на экране (и навсегда). */
export function useSeenOnce<T extends Element>(ref: React.RefObject<T | null>, threshold = 0.35): boolean {
    const [seen, setSeen] = useState(false);
    useEffect(() => {
        const el = ref.current;
        if (!el || seen) return;
        if (typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
        const io = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) { setSeen(true); io.disconnect(); }
        }, { threshold });
        io.observe(el);
        return () => io.disconnect();
    }, [ref, seen, threshold]);
    return seen;
}
