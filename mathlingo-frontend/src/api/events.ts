// src/api/events.ts — события окна, которыми слой API сообщает интерфейсу
// о состоянии сервера (без зависимости компонентов от axios-перехватчиков).

/** Сервер в режиме обслуживания (503, code=maintenance). */
export const MAINTENANCE_EVENT = 'mathlingo:maintenance';

/** Сервер ответил 404 с code=feature_disabled: функция выключена флагом.
 *  detail: { feature: string } — интерфейс перечитывает флаги. */
export const FEATURE_DISABLED_EVENT = 'mathlingo:feature-disabled';
