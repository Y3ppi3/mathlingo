// src/components/games/GameGuideParts.tsx
//
// Общие куски онбординга, одинаковые для всех игр: «что это развивает» и
// проводка первого хода. Данные — в src/games/guide.ts, здесь только вид.
//
// Раньше каждая игра объясняла себя сама, и получалось неровно: механику
// описывали все, а математику за метафорой называли единицы. Эти два блока
// вставляются в интро любой игры одной строкой.
import { isPreviewMode } from '../../games/learningContext';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameId } from '../../api/studentApi';
import { guideOf } from '../../games/guide';

/** Ключ «проводку уже видели» — по игре, в браузере игрока. */
const seenKey = (gameId: GameId) => `mathlingo:firstMove:${gameId}`;

const wasSeen = (gameId: GameId): boolean => {
    // Приватное окно и заблокированные site data кидают прямо на чтении,
    // поэтому доступ обёрнут: подсказка не должна ронять игру.
    try {
        return localStorage.getItem(seenKey(gameId)) === 'done';
    } catch {
        return false;
    }
};

const markSeen = (gameId: GameId): void => {
    try {
        // Предпросмотр администратора не отмечает подсказку прочитанной за ученика.
        if (!isPreviewMode()) localStorage.setItem(seenKey(gameId), 'done');
    } catch {
        /* не сохранилось — подсказка просто появится в следующий раз */
    }
};

/**
 * «Это про …» — размыкает метафору игры до математики. Ставится в конец
 * интро, после правил: сначала человек понимает, что делать, и только потом
 * узнаёт, как это называется.
 */
export const TeachesNote = ({ gameId }: { gameId: GameId }) => {
    const guide = guideOf(gameId);
    if (!guide) return null;

    return (
        <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700">
            <p className="text-sm text-gray-600 dark:text-gray-300">
                <span className="font-medium text-gray-900 dark:text-white">📐 Это про: </span>
                <span className="font-medium text-brand dark:text-brand-light">{guide.concept}</span>
                {'. '}
                {guide.bridge}
            </p>
        </div>
    );
};

/** Нумерованные шаги первого хода — одни и те же в интро и в подсказке. */
export const FirstMoveSteps = ({ gameId, compact = false }: { gameId: GameId; compact?: boolean }) => {
    const guide = guideOf(gameId);
    if (!guide) return null;

    return (
        <ol className={`space-y-1.5 ${compact ? 'text-xs' : 'text-sm'} text-gray-600 dark:text-gray-300`}>
            {guide.firstMove.map((step, i) => (
                <li key={step} className="flex gap-2">
                    <span className="shrink-0 font-bold text-brand dark:text-brand-light">{i + 1}.</span>
                    <span>{step}</span>
                </li>
            ))}
        </ol>
    );
};

/**
 * Проводка первого хода прямо в игре: компактная карточка с шагами, которая
 * исчезает, как только игрок начал действовать.
 *
 * Почему можно исчезать без спроса: те же шаги остались в интро, а интро
 * возвращается кнопкой «?» — так что ничего не теряется. Показывается один
 * раз на игру (браузер игрока помнит), чтобы не мешать на втором заходе.
 */
export const FirstMoveHint = ({ gameId }: { gameId: GameId }) => {
    const guide = guideOf(gameId);
    const [visible, setVisible] = useState(() => Boolean(guide) && !wasSeen(gameId));
    const panelRef = useRef<HTMLDivElement | null>(null);

    const dismiss = () => {
        setVisible(false);
        markSeen(gameId);
    };

    useEffect(() => {
        if (!visible) return;
        // Первое действие игрока = первый клик ВНЕ самой карточки.
        //
        // Именно click, а НЕ pointerdown: pointerdown приходит до того, как
        // нажатие дошло до кнопки под курсором. Карточка успевала исчезнуть,
        // вёрстка подпрыгивала — и клик, который её закрыл, промахивался мимо
        // цели. На click действие игрока уже засчитано, и сдвиг безвреден.
        const onClick = (e: MouseEvent) => {
            if (panelRef.current?.contains(e.target as Node)) return;
            setVisible(false);
            markSeen(gameId);
        };
        // Подписка откладывается на следующий тик. Карточка появляется как раз
        // по клику «Понятно» — и если подписаться сразу, ЭТОТ ЖЕ клик догоняет
        // document уже с нашим слушателем, и подсказка гаснет, не показавшись.
        const armed = window.setTimeout(() => document.addEventListener('click', onClick), 0);
        return () => {
            window.clearTimeout(armed);
            document.removeEventListener('click', onClick);
        };
    }, [visible, gameId]);

    if (!visible || !guide) return null;

    return (
        <div
            ref={panelRef}
            className="mb-4 p-4 rounded-2xl border border-brand/30 dark:border-brand/40 bg-brand/5 dark:bg-brand/10 animate-pop-in"
        >
            <div className="flex items-start justify-between gap-3 mb-2">
                <span className="text-sm font-extrabold text-gray-900 dark:text-white">
                    Первый ход
                </span>
                <button
                    type="button"
                    onClick={dismiss}
                    className="-my-3 -mr-2 inline-flex min-h-11 shrink-0 items-center px-2 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                >
                    дальше сам ✕
                </button>
            </div>
            <FirstMoveSteps gameId={gameId} compact />
        </div>
    );
};

/**
 * Кнопка продолжения вводного экрана. Прилипает к низу видимой области, пока
 * правила прокручиваются над ней: кнопка доступна с первого экрана и на телефоне.
 * `className` — поля и фон под конкретный контейнер (по умолчанию — карточка p-6 / sm:p-8).
 */
export const IntroActions = ({
    children,
    className = 'bottom-0 -mx-6 -mb-6 px-6 sm:-mx-8 sm:-mb-8 sm:px-8 bg-white dark:bg-gray-800',
}: { children: ReactNode; className?: string }) => (
    <div data-intro-actions className={`sticky z-10 mt-4 rounded-b-[inherit] border-t border-gray-200 dark:border-gray-700 py-3 [&_button]:min-h-11 ${className}`}>
        {children}
    </div>
);
