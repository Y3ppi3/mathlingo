// src/games/rankRecipe/session.ts
//
// «Уже видел» на время сессии вкладки: вводный экран и пробный раунд
// показываются один раз, а не перед каждым уровнем. Повторно — из «Как играть».
// Отдельный модуль, чтобы компонент экспортировал только компонент (Fast Refresh).

export const rankRecipeSession = {
    introSeen: false,
    trialSeen: false,
};

/** Только для тестов: сбросить «уже видел» между сценариями. */
export const resetRankRecipeSessionForTests = () => {
    rankRecipeSession.introSeen = false;
    rankRecipeSession.trialSeen = false;
};
