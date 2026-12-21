// src/hooks/useRulesDialog.ts
//
// Правила игры («Как играть») с клавиатуры — одинаково во всех играх.
//   • Открылись — фокус в правилах (на сам блок, чтобы чтение шло с начала),
//     без прокрутки: длинные правила не должны прыгать к середине.
//   • Escape закрывает так же, как кнопка «Понятно…».
//   • В модальном окне Tab не уходит под затемнение, а ходит по кругу.
//   • Закрылись — фокус возвращается туда, откуда правила открыли («?»).
//     Если этой кнопки уже нет в DOM (экран правил заменял поле), — к новой
//     кнопке «Как играть». Первое закрытие при входе в игру фокус не трогает.
//   • Экран правил вместо поля (modal: false) после закрытия возвращает
//     страницу к началу: иначе поле открывалось бы там, где была кнопка
//     «Понятно» внизу длинных правил, и начало поля оставалось за экраном.
import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface RulesDialogOptions {
    /** true — окно поверх поля (ловушка Tab); false — экран правил вместо поля. */
    modal?: boolean;
}

export const useRulesDialog = <T extends HTMLElement = HTMLDivElement>(
    open: boolean,
    onClose: () => void,
    { modal = true }: RulesDialogOptions = {},
): RefObject<T | null> => {
    const ref = useRef<T | null>(null);
    const closeRef = useRef(onClose);
    closeRef.current = onClose;
    // Откуда открыли: кнопка «?» — вернуть фокус ей; body (вход в игру) — не трогать.
    const openerRef = useRef<HTMLElement | 'help' | null>(null);
    const wasOpen = useRef(false);
    // Первый показ при входе в игру — не «открыли кнопкой»: фокус потом не трогаем.
    const mounted = useRef(false);

    useEffect(() => {
        const entry = !mounted.current;
        mounted.current = true;
        if (!open) {
            if (wasOpen.current) {
                wasOpen.current = false;
                const opener = openerRef.current;
                openerRef.current = null;
                if (!modal) window.scrollTo({ top: 0 });
                if (opener) {
                    const target = opener !== 'help' && opener.isConnected
                        ? opener
                        : document.querySelector<HTMLElement>('button[aria-label="Как играть"]');
                    target?.focus({ preventScroll: !modal });
                }
            }
            return;
        }
        wasOpen.current = true;
        const active = document.activeElement as HTMLElement | null;
        // Экран правил заменяет поле, и нажатая «?» к этому моменту уже снята с
        // DOM — фокус на body. Тогда вернёмся к новой кнопке «Как играть».
        openerRef.current = entry ? null
            : active && active !== document.body && !ref.current?.contains(active) ? active : 'help';
        ref.current?.focus({ preventScroll: true });

        const onKey = (e: KeyboardEvent) => {
            const root = ref.current;
            if (!root) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                closeRef.current();
                return;
            }
            if (!modal || e.key !== 'Tab') return;
            const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
            if (items.length === 0) return;
            const first = items[0];
            const last = items[items.length - 1];
            const current = document.activeElement;
            if (e.shiftKey && (current === first || current === root)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && (current === last || !root.contains(current))) {
                e.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open, modal]);

    return ref;
};
