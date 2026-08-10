// src/games/basisEmpire/save.ts
//
// Состояние империи между заходами — то, что уезжает в user_game_state.
//
// Формат принадлежит клиенту: бэкенд хранит JSON и не знает, что внутри.
// Поэтому обратная совместимость — забота ЭТОГО файла. Сохранение может
// прийти из старой версии игры, из другого устройства, из ручной правки —
// и загрузка обязана в любом случае дать рабочее состояние, а не белый экран.
// Отсюда sanitizeSave: неизвестные цеха выбрасываются, числа зажимаются,
// дубликаты схлопываются. Игрок теряет цех, которого больше нет в игре, —
// но не теряет всё остальное.
//
// Никаких импортов React/DOM.
import { warehouseCapacity } from './economy';
import { isKnownWorkshop, STARTER_WORKSHOP_IDS, workshopById } from './workshops';

/** Версия формата. Растёт, когда меняется смысл полей, а не их набор. */
export const SAVE_VERSION = 1;

/** Больше цехов в конвейер завода не влезает — иначе цепочка не читается. */
export const MAX_FACTORY_CHAIN = 5;

export interface EmpireSave {
    version: number;
    /** Цепочка завода: она же источник idle-дохода. */
    chain: string[];
    unlocked: string[];
    coins: number;
    /** Накоплено на складе, ждёт разгрузки. */
    stored: number;
    completedOrders: string[];
}

export const initialSave = (): EmpireSave => ({
    version: SAVE_VERSION,
    chain: [],
    unlocked: [...STARTER_WORKSHOP_IDS],
    coins: 0,
    stored: 0,
    completedOrders: [],
});

const finiteOrZero = (value: unknown, min = 0): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(min, value) : min;

const uniqueKnownIds = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of value) {
        if (typeof item !== 'string' || !isKnownWorkshop(item) || seen.has(item)) continue;
        seen.add(item);
        out.push(item);
    }
    return out;
};

const uniqueStrings = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((item): item is string => typeof item === 'string'))];
};

/**
 * Приводит что угодно к валидному состоянию. Важные инварианты, которые тут
 * восстанавливаются:
 *   • стартовые цеха разблокированы всегда (иначе игрок с битым сохранением
 *     остаётся без единого цеха и без монет — то есть насовсем);
 *   • в цепочке только разблокированное и только по одному разу;
 *   • на складе не больше его вместимости.
 */
export const sanitizeSave = (raw: unknown): EmpireSave => {
    const source = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;

    const unlocked = [...new Set([...STARTER_WORKSHOP_IDS, ...uniqueKnownIds(source.unlocked)])];
    const chain = uniqueKnownIds(source.chain)
        .filter((id) => unlocked.includes(id))
        .slice(0, MAX_FACTORY_CHAIN);
    const stored = Math.min(finiteOrZero(source.stored), warehouseCapacity(unlocked.length));

    return {
        version: SAVE_VERSION,
        chain,
        unlocked,
        coins: Math.floor(finiteOrZero(source.coins)),
        stored,
        completedOrders: uniqueStrings(source.completedOrders),
    };
};

/** Вместимость склада при текущем сохранении. */
export const capacityOf = (save: EmpireSave): number => warehouseCapacity(save.unlocked.length);

/** Хватает ли монет на цех и не куплен ли он уже. */
export const canUnlock = (save: EmpireSave, workshopId: string): boolean => {
    if (!isKnownWorkshop(workshopId) || save.unlocked.includes(workshopId)) return false;
    return save.coins >= workshopById(workshopId).cost;
};

export const unlockWorkshop = (save: EmpireSave, workshopId: string): EmpireSave => {
    if (!canUnlock(save, workshopId)) return save;
    return {
        ...save,
        coins: save.coins - workshopById(workshopId).cost,
        unlocked: [...save.unlocked, workshopId],
    };
};

/** Разгрузка склада: всё накопленное уходит в монеты. */
export const collectWarehouse = (save: EmpireSave): EmpireSave => {
    const amount = Math.floor(save.stored);
    if (amount <= 0) return save;
    return { ...save, coins: save.coins + amount, stored: save.stored - amount };
};

/**
 * Замена цепочки завода. Молча чинит вход (только разблокированное, без
 * дубликатов, не длиннее лимита) — цепочка приходит из UI, и уронить игру
 * из-за рассинхрона перетаскивания было бы худшим из вариантов.
 */
export const setFactoryChain = (save: EmpireSave, chain: readonly string[]): EmpireSave => ({
    ...save,
    chain: uniqueKnownIds(chain).filter((id) => save.unlocked.includes(id)).slice(0, MAX_FACTORY_CHAIN),
});

/** Отметка о сданном заказе + награда. Повторная сдача награду не приносит. */
export const completeOrder = (save: EmpireSave, orderId: string, reward: number): EmpireSave => {
    if (save.completedOrders.includes(orderId)) return save;
    return {
        ...save,
        coins: save.coins + Math.max(0, Math.floor(reward)),
        completedOrders: [...save.completedOrders, orderId],
    };
};
