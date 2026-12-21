// src/games/eigenArrow/session.ts
//
// «Пробное умножение уже видели» — на сессию вкладки, как вводная. Отдельный
// модуль, чтобы файл компонента экспортировал только компоненты.
export const eigenArrowSession = { trialSeen: false };

export const resetEigenArrowSessionForTests = (): void => {
    eigenArrowSession.trialSeen = false;
};
