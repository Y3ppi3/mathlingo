// Каталог тем в админке (superadmin и content_manager), docs/CATALOG.md.
// adminApi отдаёт 4xx как обычный ответ: без unwrap отказ выглядел бы успехом.
import { adminApi, unwrap } from './adminApi';

export type CatalogProblem = 'inactive' | 'no_diagnostic' | 'diagnostic_unpublished' | 'no_practice' | 'no_recheck'
    | 'same_group' | 'sets_overlap' | 'foreign_tasks' | 'no_criterion' | 'criterion_too_high' | 'duration_missing'
    | 'durations_unconfirmed' | 'prerequisite_cycle' | 'prerequisite_unpublished';

export interface CatalogItem {
    skill_id: number; name: string; subject_id: number; subject_name: string;
    practice_group_id: number | null; recheck_group_id: number | null;
    min_correct: number | null; durations_confirmed: boolean;
    requires: number[]; published: boolean; available: boolean;
    problems: CatalogProblem[];
    groups: { id: number; name: string }[];
}
export type CatalogEntry = Pick<CatalogItem,
    'practice_group_id' | 'recheck_group_id' | 'min_correct' | 'durations_confirmed' | 'requires'>;

const B = '/admin/catalog';

export const catalogAdmin = {
    list: () => unwrap(adminApi.get<CatalogItem[]>(B)),
    save: (id: number, entry: CatalogEntry) => unwrap(adminApi.put(`${B}/${id}`, entry)),
    publish: (id: number) => unwrap(adminApi.post(`${B}/${id}/publish`)),
    unpublish: (id: number) => unwrap(adminApi.post(`${B}/${id}/unpublish`)),
};
