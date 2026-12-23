import { fetchOnboarding } from '../../api/onboardingApi';

/** Вести ли ученика к онбордингу. Выключенный раздел или сбой — нет. */
export async function needsOnboarding(): Promise<boolean> {
    try {
        const data = await fetchOnboarding();
        return data.eligible && !data.profile;
    } catch {
        return false;
    }
}
