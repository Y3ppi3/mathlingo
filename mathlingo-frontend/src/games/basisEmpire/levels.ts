// src/games/basisEmpire/levels.ts
//
// Заказы — уровни игры. Живут в коде, а не в БД: у уровня нет ничего, что
// нужно было бы редактировать без релиза, зато есть проверки честности,
// которые дешевле держать тестом рядом с конфигом (см. buildOrder).
//
// Прогрессия идёт по трём осям сразу, и каждая добавляет своё:
//   • число мест в цепочке — длина рассуждения;
//   • размер полки — сколько вариантов надо отбросить;
//   • число живых ресурсов — ранние заказы вообще не трогают эссенцию, и
//     третья координата стоит на месте, пока игрок привыкает к первым двум.
//
// Никаких импортов React/DOM.
import { buildOrder, type Order, type OrderSpec } from './orders';

export const ORDER_SPECS: readonly OrderSpec[] = [
    {
        id: 'bs-1',
        title: 'Первая смена',
        brief: 'Два цеха, два места. Просто попробуйте оба порядка и посмотрите, что изменится.',
        slots: 2,
        workshopIds: ['smelter', 'cutter'],
        reward: 400,
        seed: 1,
    },
    {
        id: 'bs-2',
        title: 'Лишний цех',
        brief: 'На полке три цеха, а мест по-прежнему два. Один окажется лишним.',
        slots: 2,
        workshopIds: ['smelter', 'cutter', 'fair'],
        reward: 600,
        seed: 7,
    },
    {
        id: 'bs-3',
        title: 'Длинная линия',
        brief: 'Три места. Порядок теперь решает не одну развилку, а сразу несколько.',
        slots: 3,
        workshopIds: ['smelter', 'cutter', 'fair', 'forge'],
        reward: 900,
        seed: 3,
    },
    {
        id: 'bs-4',
        title: 'Эссенция',
        brief: 'В дело вступает третий ресурс. Сама эссенция не появится — до неё надо довести.',
        slots: 3,
        workshopIds: ['cutter', 'forge', 'alchemy', 'fair'],
        reward: 1400,
        seed: 1,
    },
    {
        id: 'bs-5',
        title: 'Полный цикл',
        brief: 'Четыре места, пять цехов, все три ресурса. Заказчик знает, чего хочет.',
        slots: 4,
        workshopIds: ['smelter', 'cutter', 'fair', 'alchemy', 'caravan'],
        reward: 2000,
        seed: 4,
    },
];

/**
 * Заказы строятся один раз на модуль: перебор расстановок стоит миллисекунды,
 * но пересобирать его на каждый рендер незачем, а объекты Order неизменяемы.
 */
export const ORDERS: readonly Order[] = ORDER_SPECS.map(buildOrder);

export const orderById = (id: string): Order | undefined =>
    ORDERS.find((order) => order.spec.id === id);

/** Все цеха, встречающиеся в заказах, — их игроку и придётся разблокировать. */
export const workshopsUsedInOrders = (): string[] =>
    [...new Set(ORDER_SPECS.flatMap((spec) => [...spec.workshopIds]))];
