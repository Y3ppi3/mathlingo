// src/hooks/useGameTelemetry.ts
//
// React-обёртка над буфером телеметрии. Вся логика пакетирования — в чистом
// модуле src/api/telemetryBuffer.ts, здесь только привязка к жизненному циклу
// компонента: один буфер на всё время жизни страницы, отправка накопленного
// при сворачивании вкладки и при уходе со страницы.
import { useEffect, useMemo } from 'react';
import { postGameEvents, type GameId } from '../api/studentApi';
import { createTelemetryBuffer, type TelemetryBuffer } from '../api/telemetryBuffer';

export type GameTelemetry = Pick<TelemetryBuffer, 'emit' | 'resetSession'>;

export const useGameTelemetry = (gameId: GameId): GameTelemetry => {
    const buffer = useMemo(() => createTelemetryBuffer(gameId, postGameEvents), [gameId]);

    useEffect(() => {
        // Сворачивание вкладки и уход со страницы — последний шанс отправить
        // накопленное. Гарантии нет: браузер вправе оборвать запрос при
        // закрытии вкладки, и это осознанная цена пакетирования.
        const onVisibilityChange = () => {
            if (document.visibilityState === 'hidden') buffer.flush();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            document.removeEventListener('visibilitychange', onVisibilityChange);
            buffer.flush();
        };
    }, [buffer]);

    return buffer;
};

export default useGameTelemetry;
