// Ключи флагов, которые видит интерфейс ученика, и значения по умолчанию.
export type FeatureKey = 'ai_assistant' | 'ai_lessons' | 'tutors' | 'leaderboard' | 'registration' | 'experimental_games' | 'adaptive_learning' | 'experimental_sections' | 'maintenance_mode' | 'teacher_accounts' | 'onboarding' | 'tariffs';

/** Совпадает с default в app/services/feature_flags.py (тест features.test.ts сверяет). */
export const FALLBACK: Record<FeatureKey, boolean> = {
    ai_assistant: false, ai_lessons: false, tutors: true, leaderboard: true, registration: true,
    experimental_games: false, adaptive_learning: false, experimental_sections: false, maintenance_mode: false,
    teacher_accounts: false, onboarding: false, tariffs: false,
};
