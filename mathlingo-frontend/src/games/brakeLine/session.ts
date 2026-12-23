// src/games/brakeLine/session.ts
//
// «Пробный пример уже видели» — на сессию вкладки, как вводная. Отдельный
// модуль, чтобы файл компонента экспортировал только компоненты.
export const brakeLineSession = { trialSeen: false };

export const resetBrakeLineSessionForTests = (): void => {
    brakeLineSession.trialSeen = false;
};
