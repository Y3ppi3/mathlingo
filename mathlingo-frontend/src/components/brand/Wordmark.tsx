// src/components/brand/Wordmark.tsx
//
// Словесный знак MathLingo: «Math» — тёмно-синий, «Lingo» — бирюзовый, под
// «Lingo» — изогнутое бирюзовое подчёркивание (как на утверждённом
// бренд-листе). Знак стабилен: не зависит от палитры Чубзика из «Мой Чубзик».
// Текст — настоящий текст (переводится не нужно: это имя), подчёркивание —
// SVG без inline-стилей, цвет через currentColor.
interface Props {
    className?: string;
    /** Скрыть текст визуально на узких экранах, оставив его для дикторов. */
    srOnlyBelow420?: boolean;
}

export default function Wordmark({ className = '', srOnlyBelow420 = false }: Props) {
    return (
        <span
            className={`${srOnlyBelow420 ? 'max-[419px]:sr-only ' : ''}relative inline-flex items-baseline whitespace-nowrap font-extrabold tracking-tight leading-none ${className}`}
            data-testid="wordmark"
        >
            <span className="text-[#12304F] dark:text-[#EAF3F7]">Math</span>
            <span className="relative text-[#0E9488] dark:text-[#3DD5C7]">
                Lingo
                <svg
                    className="absolute left-0 -bottom-[0.32em] h-[0.34em] w-full overflow-visible"
                    viewBox="0 0 100 12"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    focusable="false"
                >
                    <path d="M3 8.5 C28 1.5 70 1 97 6.5" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                </svg>
            </span>
        </span>
    );
}
