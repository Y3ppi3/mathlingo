// src/games/tangentBeat/session.ts
//
// Пробный бит показывается один раз за сессию вкладки (решён или пропущен);
// повторно — из «Как играть» на «Первом чарте». Отдельный модуль, чтобы
// компонент экспортировал только компонент (Fast Refresh).

export const tangentBeatSession = { trialSeen: false };

/** Только для тестов. */
export const resetTangentBeatSessionForTests = () => {
    tangentBeatSession.trialSeen = false;
};
