// src/components/games/RulesModal.tsx
//
// Окно правил «Как играть» поверх игры — одно на все игры.
//   • Текст прокручивается внутри окна, кнопки продолжения (<RulesFooter>)
//     закреплены внизу и всегда на экране, даже на 375×600.
//   • Окно — в портале поверх навбара; пока оно открыто, всё приложение
//     (#root: шапка, меню профиля, поле) получает inert — ни клик, ни Tab
//     туда не попадают, — а страница под окном не прокручивается.
//   • Открылось — фокус в текст правил (стрелки и PageDown прокручивают его);
//     Tab ходит по кругу внутри окна; Escape закрывает, как «Понятно».
//   • Закрылось — фокус возвращается туда, откуда открыли («?»), если этот
//     элемент ещё на странице. Первый показ при входе в игру фокус не трогает.
import {
    Children, isValidElement, useEffect, useLayoutEffect, useRef,
    type ReactElement, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Кнопки продолжения: закреплены под прокручиваемым текстом. */
export const RulesFooter = ({ children }: { children: ReactNode }) => <>{children}</>;

/** Сколько окон правил открыто: inert снимаем, когда закрылось последнее. */
let openCount = 0;

const lockApp = (): void => {
    openCount += 1;
    if (openCount > 1) return;
    document.getElementById('root')?.setAttribute('inert', '');
    document.body.style.overflow = 'hidden';
};

const unlockApp = (): void => {
    openCount = Math.max(0, openCount - 1);
    if (openCount > 0) return;
    document.getElementById('root')?.removeAttribute('inert');
    document.body.style.overflow = '';
};

interface RulesModalProps {
    /** Закрыть правила — то же, что кнопка «Понятно…» (Escape). */
    onClose: () => void;
    /** Подпись окна для чтения с экрана. */
    label?: string;
    children: ReactNode;
}

export const RulesModal = ({ onClose, label = 'Как играть', children }: RulesModalProps) => {
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const closeRef = useRef(onClose);
    closeRef.current = onClose;

    const parts = Children.toArray(children);
    const isFooter = (c: unknown): c is ReactElement => isValidElement(c) && c.type === RulesFooter;
    const footer = parts.filter(isFooter);
    const body = parts.filter((c) => !isFooter(c));

    // До отрисовки следующего кадра: запомнить, откуда открыли, и закрыть приложение.
    useLayoutEffect(() => {
        const active = document.activeElement as HTMLElement | null;
        const opener = active && active !== document.body ? active : null;
        lockApp();
        bodyRef.current?.focus({ preventScroll: true });
        return () => {
            unlockApp();
            // Кнопка «?» могла пересоздаться (поле перерисовалось) — ищем её заново.
            const target = opener?.isConnected ? opener
                : opener ? document.querySelector<HTMLElement>('button[aria-label="Как играть"]') : null;
            target?.focus({ preventScroll: true });
        };
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const root = dialogRef.current;
            if (!root) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closeRef.current();
                return;
            }
            if (e.key !== 'Tab') return;
            const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
            if (items.length === 0) { e.preventDefault(); return; }
            const first = items[0];
            const last = items[items.length - 1];
            const current = document.activeElement;
            if (e.shiftKey && (current === first || !root.contains(current) || current === bodyRef.current)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && (current === last || !root.contains(current))) {
                e.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, []);

    return createPortal(
        <div className="fixed inset-0 z-[60] flex bg-black/50 p-3 sm:p-6" data-rules-overlay>
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                data-rules-root
                className="m-auto flex max-h-full w-full max-w-sm flex-col overflow-hidden card-soft animate-pop-in"
            >
                <div
                    ref={bodyRef}
                    tabIndex={-1}
                    data-rules-body
                    className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 pb-4 focus:outline-none"
                >
                    {body}
                </div>
                {footer.length > 0 && (
                    <div data-rules-footer
                        className="shrink-0 border-t border-gray-100 dark:border-gray-700 px-6 pt-3 pb-4 [&>*:first-child]:mt-0">
                        {footer}
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
};

export default RulesModal;

/** Кнопка «?» — снова открыть правила посреди раунда. */
export const RulesHelpButton = ({ onClick, className = '' }: { onClick: () => void; className?: string }) => (
    <button
        type="button"
        onClick={onClick}
        aria-label="Как играть"
        title="Как играть"
        className={`inline-flex h-11 w-11 -my-1 sm:my-0 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-full border-2 border-gray-200 dark:border-gray-600 text-xs font-bold text-gray-500 dark:text-gray-400 hover:border-brand hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-light transition-colors ${className}`}
    >
        ?
    </button>
);

/** Кнопка продолжения в правилах, открытых посреди раунда. */
export const RulesResumeButton = ({ onClick, label = 'Понятно, продолжаем' }: { onClick: () => void; label?: string }) => (
    <button
        type="button"
        onClick={onClick}
        className="btn-3d w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
    >
        {label}
    </button>
);
