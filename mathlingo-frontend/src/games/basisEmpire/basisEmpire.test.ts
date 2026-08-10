// src/games/basisEmpire/basisEmpire.test.ts
//
// Тесты «Империи базисов». Главные из них — не про код, а про честность
// уровней: заказ, в котором порядок не важен, или в котором цель достижима
// короче объявленного par, выглядит рабочим и молча учит неправильному.
import { describe, expect, it } from 'vitest';
import { frFormat } from '../matrix/fraction';
import { vectorEquals } from '../matrix/forms';
import {
    accrue, chainOutputNumbers, outputValue, ratePerSecond, secondsUntilFull, warehouseCapacity,
} from './economy';
import {
    availableWorkshops, canInsert, createRun, freeSlots, insertPreview, insertWorkshop,
    removeAt, starsForRun,
} from './engine';
import { ORDERS, ORDER_SPECS, orderById } from './levels';
import { arrangements, buildOrder, distinctOutputCount, hitsTarget, previewOutput } from './orders';
import {
    canUnlock, capacityOf, collectWarehouse, completeOrder, initialSave, MAX_FACTORY_CHAIN,
    sanitizeSave, setFactoryChain, unlockWorkshop,
} from './save';
import { BASE_INPUT, DIMENSION, isKnownWorkshop, RESOURCES, STARTER_WORKSHOP_IDS, WORKSHOPS, workshopById } from './workshops';

describe('workshops', () => {
    it('матрицы квадратные нужной размерности', () => {
        for (const item of WORKSHOPS) {
            expect(item.matrix.length).toBe(DIMENSION);
            expect(item.matrix.every((row) => row.length === DIMENSION)).toBe(true);
        }
        expect(RESOURCES.length).toBe(DIMENSION);
        expect(BASE_INPUT.length).toBe(DIMENSION);
    });

    it('коэффициенты неотрицательны, диагональ положительна', () => {
        // Это и есть гарантия, что доход нельзя обнулить никаким порядком:
        // роадмап предлагал предупреждать игрока о «рискованных» цехах, но
        // рискованных цехов просто нет.
        for (const item of WORKSHOPS) {
            item.matrix.forEach((row, i) => {
                row.forEach((cell, j) => {
                    const value = Number(frFormat(cell));
                    expect(value).toBeGreaterThanOrEqual(0);
                    if (i === j) expect(value).toBeGreaterThan(0);
                });
            });
        }
    });

    it('любая цепочка даёт строго положительный выход', () => {
        const all = WORKSHOPS.map((item) => item.id);
        for (const chain of arrangements(all.slice(0, 4), 3)) {
            expect(chainOutputNumbers(chain).every((value) => value > 0)).toBe(true);
        }
    });

    it('id уникальны, стартовые цеха бесплатны', () => {
        expect(new Set(WORKSHOPS.map((w) => w.id)).size).toBe(WORKSHOPS.length);
        expect(STARTER_WORKSHOP_IDS.length).toBeGreaterThanOrEqual(2);
        for (const id of STARTER_WORKSHOP_IDS) expect(workshopById(id).cost).toBe(0);
    });

    it('неизвестный цех — ошибка, а не тихо укороченная цепочка', () => {
        expect(() => workshopById('нет такого')).toThrow();
        expect(isKnownWorkshop('smelter')).toBe(true);
        expect(isKnownWorkshop('нет такого')).toBe(false);
    });
});

describe('orders: генерация', () => {
    it('arrangements перечисляет размещения без повторений', () => {
        expect(arrangements(['a', 'b', 'c'], 2)).toHaveLength(6);
        expect(arrangements(['a', 'b', 'c'], 3)).toHaveLength(6);
        expect(arrangements(['a', 'b'], 3)).toHaveLength(0);
        expect(arrangements(['a', 'b'], 0)).toEqual([[]]);
        // Ни один цех не повторяется внутри расстановки.
        for (const chain of arrangements(['a', 'b', 'c'], 3)) {
            expect(new Set(chain).size).toBe(chain.length);
        }
    });

    it('отбраковывает полку, где все цеха коммутируют', () => {
        // Три диагональные матрицы: перестановка ничего не меняет, заказ
        // закрывается любым порядком — учить такому нечему.
        expect(distinctOutputCount(['smelter', 'forge', 'shrine'], 3)).toBe(1);
        expect(() => buildOrder({
            id: 'test-commuting', title: 'тест', brief: '', slots: 3,
            workshopIds: ['smelter', 'forge', 'shrine'], reward: 1, seed: 1,
        })).toThrow(/порядок/);
    });

    it('отбраковывает спецификацию, где мест больше, чем цехов', () => {
        expect(() => buildOrder({
            id: 'test-slots', title: 'тест', brief: '', slots: 4,
            workshopIds: ['smelter', 'cutter'], reward: 1, seed: 1,
        })).toThrow();
    });

    it('генерация детерминирована по seed', () => {
        const spec = {
            id: 'test-seed', title: 'тест', brief: '', slots: 3,
            workshopIds: ['smelter', 'cutter', 'fair', 'forge'], reward: 1, seed: 42,
        };
        expect(buildOrder(spec).solution).toEqual(buildOrder(spec).solution);
    });
});

describe('levels: честность всех заказов', () => {
    it('эталонное решение действительно попадает в цель', () => {
        for (const order of ORDERS) {
            expect(hitsTarget(order, order.solution)).toBe(true);
        }
    });

    it('решение единственно — в цель не попасть случайной расстановкой', () => {
        for (const order of ORDERS) {
            const hits = arrangements(order.spec.workshopIds, order.spec.slots)
                .filter((chain) => hitsTarget(order, chain));
            expect(hits).toHaveLength(1);
            expect(hits[0]).toEqual(order.solution);
        }
    });

    it('par честен: короче эталона в цель не попасть', () => {
        // Независимая проверка перебором — намеренно НЕ переиспользует
        // внутренние отбраковки генератора: если ошибка в них, тест обязан
        // её увидеть, а не повторить.
        for (const order of ORDERS) {
            for (let size = 0; size < order.par; size++) {
                for (const chain of arrangements(order.spec.workshopIds, size)) {
                    expect(hitsTarget(order, chain)).toBe(false);
                }
            }
            expect(order.par).toBe(order.spec.slots);
        }
    });

    it('в каждом заказе порядок влияет на результат', () => {
        for (const order of ORDERS) {
            expect(distinctOutputCount(order.spec.workshopIds, order.spec.slots)).toBeGreaterThan(1);
        }
    });

    it('цели состоят из целых положительных чисел', () => {
        for (const order of ORDERS) {
            for (const value of order.targetNumbers) {
                expect(Number.isInteger(value)).toBe(true);
                expect(value).toBeGreaterThan(0);
            }
        }
    });

    it('id заказов уникальны и находятся по id', () => {
        expect(new Set(ORDER_SPECS.map((s) => s.id)).size).toBe(ORDER_SPECS.length);
        expect(orderById('bs-1')?.spec.title).toBe('Первая смена');
        expect(orderById('нет такого')).toBeUndefined();
    });

    it('сложность не падает от заказа к заказу и в целом растёт', () => {
        // Не строгий рост: у bs-4 столько же мест и цехов, сколько у bs-3, —
        // он сложнее по третьей оси (появляется эссенция), а её этот
        // показатель не измеряет. Проверяется отдельным тестом ниже.
        const complexity = ORDER_SPECS.map((s) => s.slots * 10 + s.workshopIds.length);
        for (let i = 1; i < complexity.length; i++) {
            expect(complexity[i]).toBeGreaterThanOrEqual(complexity[i - 1]);
        }
        expect(complexity[complexity.length - 1]).toBeGreaterThan(complexity[0]);
    });

    it('заказы окупают следующие: ждать склад ради доступа к задаче не приходится', () => {
        // Idle-слой обязан оставаться фоном. Если цена цехов для очередного
        // заказа превышает награды за предыдущие, игрок упирается в таймер —
        // «подожди десять минут, потом посчитаешь» — а это ровно та петля,
        // которой в учебном приложении быть не должно.
        let coins = 0;
        const owned = new Set(STARTER_WORKSHOP_IDS);
        for (const spec of ORDER_SPECS) {
            for (const id of spec.workshopIds) {
                if (owned.has(id)) continue;
                coins -= workshopById(id).cost;
                owned.add(id);
            }
            expect(coins, `перед заказом ${spec.id} не хватает монет`).toBeGreaterThanOrEqual(0);
            coins += spec.reward;
        }
    });

    it('ранние заказы не трогают эссенцию, поздние — трогают', () => {
        const essenceOf = (order: typeof ORDERS[number]) => order.targetNumbers[2];
        expect(essenceOf(ORDERS[0])).toBe(BASE_INPUT[2]);      // третья координата не изменилась
        expect(essenceOf(ORDERS[3])).toBeGreaterThan(BASE_INPUT[2]);
    });
});

describe('engine: сборка заказа', () => {
    const order = orderById('bs-1')!;

    it('новый забег пуст и не завершён', () => {
        const run = createRun(order);
        expect(run.chain).toEqual([]);
        expect(run.moves).toBe(0);
        expect(run.done).toBe(false);
        expect(freeSlots(run)).toBe(order.spec.slots);
        expect(availableWorkshops(run)).toEqual([...order.spec.workshopIds]);
    });

    it('эталонная расстановка закрывает заказ на три звезды', () => {
        let run = createRun(order);
        order.solution.forEach((id, i) => { run = insertWorkshop(run, id, i); });
        expect(run.done).toBe(true);
        expect(run.moves).toBe(order.par);
        expect(starsForRun(run)).toBe(3);
    });

    it('перебор стоит ходов и звёзд', () => {
        const long = orderById('bs-3')!;
        let run = createRun(long);
        // Ставим первый цех не туда, снимаем, ставим заново — два лишних хода.
        const wrong = long.spec.workshopIds.find((id) => id !== long.solution[0])!;
        run = insertWorkshop(run, wrong, 0);
        run = removeAt(run, 0);
        long.solution.forEach((id, i) => { run = insertWorkshop(run, id, i); });
        expect(run.done).toBe(true);
        expect(run.moves).toBe(long.par + 2);
        expect(starsForRun(run)).toBe(2);
    });

    it('много лишних ходов оставляют одну звезду, но заказ всё равно сдаётся', () => {
        const long = orderById('bs-3')!;
        let run = createRun(long);
        const spare = long.spec.workshopIds.find((id) => !long.solution.includes(id))!;
        for (let i = 0; i < 3; i++) {
            run = insertWorkshop(run, spare, 0);
            run = removeAt(run, 0);
        }
        long.solution.forEach((id, i) => { run = insertWorkshop(run, id, i); });
        expect(run.done).toBe(true);
        expect(starsForRun(run)).toBe(1);
    });

    it('позиция вставки меняет результат — это и есть предмет игры', () => {
        const run = insertWorkshop(createRun(order), order.spec.workshopIds[0], 0);
        const second = order.spec.workshopIds[1];
        const atStart = insertPreview(run, second, 0);
        const atEnd = insertPreview(run, second, 1);
        expect(vectorEquals(atStart, atEnd)).toBe(false);
    });

    it('превью не тратит ход и не меняет состояние', () => {
        const run = createRun(order);
        insertPreview(run, order.spec.workshopIds[0], 0);
        expect(run.moves).toBe(0);
        expect(run.chain).toEqual([]);
    });

    it('один и тот же цех дважды не поставить', () => {
        const id = order.spec.workshopIds[0];
        const run = insertWorkshop(createRun(order), id, 0);
        expect(canInsert(run, id, 0)).toBe(false);
        expect(insertWorkshop(run, id, 0)).toBe(run);
    });

    it('нельзя превысить число мест и выйти за границы позиций', () => {
        let run = createRun(order);
        order.spec.workshopIds.forEach((id, i) => { run = insertWorkshop(run, id, i); });
        expect(freeSlots(run)).toBe(0);
        expect(canInsert(run, 'fair', 0)).toBe(false);
        expect(canInsert(createRun(order), order.spec.workshopIds[0], 5)).toBe(false);
        expect(canInsert(createRun(order), 'fair', 0)).toBe(false); // цеха нет на полке
    });

    it('снятие несуществующего цеха — не ход', () => {
        const run = createRun(order);
        expect(removeAt(run, 0)).toBe(run);
        expect(removeAt(run, -1)).toBe(run);
    });

    it('незавершённый забег звёзд не даёт', () => {
        expect(starsForRun(createRun(order))).toBe(0);
    });

    it('пустая цепочка не считается попаданием', () => {
        expect(hitsTarget(order, [])).toBe(false);
    });

    it('previewOutput согласован с выходом цепочки', () => {
        expect(previewOutput(order.solution).map(frFormat))
            .toEqual(order.targetNumbers.map(String));
    });
});

describe('economy', () => {
    it('пустой завод тоже производит — иначе первых монет взять негде', () => {
        expect(chainOutputNumbers([])).toEqual([...BASE_INPUT]);
        expect(ratePerSecond([])).toBeGreaterThan(0);
    });

    it('цеха увеличивают доход', () => {
        expect(ratePerSecond(['smelter'])).toBeGreaterThan(ratePerSecond([]));
        expect(ratePerSecond(['smelter', 'cutter', 'forge'])).toBeGreaterThan(ratePerSecond(['smelter']));
    });

    it('порядок цехов влияет на доход завода, а не только на заказы', () => {
        expect(ratePerSecond(['smelter', 'cutter'])).not.toBe(ratePerSecond(['cutter', 'smelter']));
    });

    it('outputValue взвешивает ресурсы', () => {
        expect(outputValue([1, 0, 0])).toBeLessThan(outputValue([0, 0, 1]));
    });

    it('склад ограничивает начисление независимо от того, сколько прошло', () => {
        const capacity = warehouseCapacity(2);
        const rate = ratePerSecond([]);
        const day = accrue(0, rate, 86_400, capacity);
        const year = accrue(0, rate, 86_400 * 365, capacity);
        expect(day).toBe(capacity);
        expect(year).toBe(capacity);
        // Отсюда и берётся честность времени: перевод часов вперёд не даёт
        // ничего сверх полного склада.
        expect(year).toBe(day);
    });

    it('часы, ушедшие назад, не воруют накопленное', () => {
        expect(accrue(100, 5, -9999, 600)).toBe(100);
    });

    it('вместимость растёт с числом цехов', () => {
        expect(warehouseCapacity(3)).toBeGreaterThan(warehouseCapacity(0));
    });

    it('secondsUntilFull: полный склад — ноль, нулевой доход — бесконечность', () => {
        expect(secondsUntilFull(600, 5, 600)).toBe(0);
        expect(secondsUntilFull(0, 0, 600)).toBe(Infinity);
        expect(secondsUntilFull(0, 10, 600)).toBe(60);
    });
});

describe('save', () => {
    it('начальное состояние даёт стартовые цеха', () => {
        const save = initialSave();
        expect(save.unlocked).toEqual([...STARTER_WORKSHOP_IDS]);
        expect(save.coins).toBe(0);
        expect(save.chain).toEqual([]);
    });

    it('битое сохранение чинится, а не роняет игру', () => {
        const save = sanitizeSave({
            chain: ['smelter', 'smelter', 'исчезнувший-цех', 'fair'],
            unlocked: ['исчезнувший-цех'],
            coins: -100,
            stored: 10_000_000,
            completedOrders: 'не массив',
        });
        expect(save.chain).toEqual(['smelter']);          // дубликат и неизвестные убраны, fair не куплен
        expect(save.unlocked).toEqual([...STARTER_WORKSHOP_IDS]);
        expect(save.coins).toBe(0);
        expect(save.stored).toBe(capacityOf(save));       // склад зажат вместимостью
        expect(save.completedOrders).toEqual([]);
    });

    it('нечисловой склад трактуется как пустой, а не как полный', () => {
        // Infinity/NaN — это мусор, а не «очень много»: выдать за него полный
        // склад значило бы наградить за порчу сохранения.
        expect(sanitizeSave({ stored: Number.POSITIVE_INFINITY }).stored).toBe(0);
        expect(sanitizeSave({ stored: Number.NaN }).stored).toBe(0);
        expect(sanitizeSave({ coins: Number.NaN }).coins).toBe(0);
    });

    it('sanitizeSave переживает мусор на входе', () => {
        for (const junk of [null, undefined, 42, 'строка', []]) {
            expect(sanitizeSave(junk).unlocked).toEqual([...STARTER_WORKSHOP_IDS]);
        }
    });

    it('покупка цеха списывает монеты ровно один раз', () => {
        let save = { ...initialSave(), coins: 1000 };
        const cost = workshopById('fair').cost;
        save = unlockWorkshop(save, 'fair');
        expect(save.unlocked).toContain('fair');
        expect(save.coins).toBe(1000 - cost);
        // Повторная покупка ничего не делает.
        expect(unlockWorkshop(save, 'fair')).toBe(save);
    });

    it('без монет цех не купить', () => {
        const save = initialSave();
        expect(canUnlock(save, 'caravan')).toBe(false);
        expect(unlockWorkshop(save, 'caravan')).toBe(save);
    });

    it('разгрузка склада переводит накопленное в монеты', () => {
        const save = collectWarehouse({ ...initialSave(), stored: 250.7 });
        expect(save.coins).toBe(250);
        expect(save.stored).toBeCloseTo(0.7);
        // Пустой склад — не операция.
        const empty = { ...initialSave(), stored: 0 };
        expect(collectWarehouse(empty)).toBe(empty);
    });

    it('цепочка завода принимает только разблокированное и не длиннее лимита', () => {
        const save = { ...initialSave(), unlocked: [...STARTER_WORKSHOP_IDS, 'fair'] };
        expect(setFactoryChain(save, ['smelter', 'caravan', 'fair']).chain).toEqual(['smelter', 'fair']);
        const many = Array.from({ length: MAX_FACTORY_CHAIN + 3 }, () => 'smelter');
        expect(setFactoryChain(save, many).chain.length).toBeLessThanOrEqual(MAX_FACTORY_CHAIN);
    });

    it('награда за заказ выдаётся один раз', () => {
        let save = initialSave();
        save = completeOrder(save, 'bs-1', 300);
        expect(save.coins).toBe(300);
        save = completeOrder(save, 'bs-1', 300);
        expect(save.coins).toBe(300);
        expect(save.completedOrders).toEqual(['bs-1']);
    });
});
