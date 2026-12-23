import type { Plan } from '../../api/onboardingApi';

/** Экран занятия из плана; skip=practice — практику пропускаем по диагностике, retry=1 — пересдача. */
export function lessonPath(next: NonNullable<Plan['next']>): string {
    const path = `/subject/${next.subject_id}/skill/${next.skill_id}/${next.kind}`;
    if (next.retry) return `${path}?retry=1`;
    return next.skip_practice ? `${path}?skip=practice` : path;
}

/** «2027-03-01» → дата на языке интерфейса, без сдвига часовым поясом. */
export function planDate(value: string, language: string): string {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(language, { weekday: 'short', day: 'numeric', month: 'long' });
}
