// src/components/learning/ExplorerFrame.tsx
//
// Общая рамка исследования: содержимое прокручивается, кнопка выхода прилипает к
// низу видимой области. Исследование не оценивается и всегда пропускается.
import type { ReactNode } from 'react';

/** `footerClass` — где прилипает кнопка и какого цвета подложка; по умолчанию — поле игры с отступом p-4. */
export interface ExplorerProps {
    onDone: () => void;
    doneLabel: string;
    skipLabel: string;
    footerClass?: string;
}

const ExplorerFrame = ({ title, children, done, doneLabel, skipLabel, onDone, footerClass = '-bottom-4 bg-white dark:bg-gray-900' }: ExplorerProps & {
    title: string;
    children: ReactNode;
    /** Вывод уже показан — кнопка становится основной. */
    done: boolean;
}) => (
    <section className="mx-auto w-full max-w-md text-left text-gray-800 dark:text-gray-100" aria-label={title}>
        <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">{title}</h2>
        {children}
        <div data-intro-actions className={`sticky z-10 mt-3 border-t border-gray-200 dark:border-gray-700 py-3 ${footerClass}`}>
            <button
                type="button"
                data-testid="explorer-done"
                onClick={onDone}
                className={`btn-3d min-h-11 w-full px-4 py-2 text-sm ${done
                    ? 'bg-brand hover:bg-brand-dark border-brand-deep text-white'
                    : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}
            >
                {done ? doneLabel : skipLabel}
            </button>
        </div>
    </section>
);

export default ExplorerFrame;
