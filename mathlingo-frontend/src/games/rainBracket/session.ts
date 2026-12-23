// src/games/rainBracket/session.ts
//
// «Подсказку к первому участку уже прошли» — на сессию вкладки, как вводная.
// Отдельный модуль, чтобы файл компонента экспортировал только компоненты.
export const rainBracketSession = { coachDone: false };

export const resetRainBracketSessionForTests = (): void => {
    rainBracketSession.coachDone = false;
};
