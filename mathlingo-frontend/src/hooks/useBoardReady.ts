// src/hooks/useBoardReady.ts
//
// «Игрок впервые на обычном игровом поле» — для игр с пробным примером перед
// полем. Колбэк срабатывает один раз за жизнь компонента: повтор примера через
// «Как играть» и возврат на поле новый заход не открывают. Страница по этому
// сигналу отправляет отложенный level_start (useGameLevels.beginLevel).
import { useEffect, useRef, type MutableRefObject } from 'react';

export const useBoardReady = (onBoard: boolean, onBoardReady?: () => void): void => {
    const fired = useRef(false);
    useEffect(() => {
        if (!onBoard || fired.current) return;
        fired.current = true;
        onBoardReady?.();
    }, [onBoard, onBoardReady]);
};

/**
 * Пока открыт пробный пример, часы раунда стоят: время примера прибавляется к
 * отметке старта при его закрытии. Так повтор через «Как играть» посреди
 * раунда не обнуляет уже набежавшее время и не дарит лишнее.
 */
export const useTrialPause = (showTrial: boolean, startRef: MutableRefObject<number>): void => {
    useEffect(() => {
        if (!showTrial) return;
        const openedAt = Date.now();
        return () => { startRef.current += Date.now() - openedAt; };
    }, [showTrial, startRef]);
};
