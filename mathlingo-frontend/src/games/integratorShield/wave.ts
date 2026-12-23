// src/games/integratorShield/wave.ts
//
// Ядро «Щита интегратора». Волна — это таймлайн из минут, по которым игрок
// раскладывает плитки заряда. Запас щита к минуте m — это сумма всех плиток
// слева минус уже поглощённый урон, то есть НАКОПЛЕННАЯ величина: интеграл
// мощности зарядки, посчитанный клеточками.
//
// Правило, которому игра учит:
// ЗАПАС К УДАРУ — ЭТО ПЛОЩАДЬ ПОД ГРАФИКОМ ЗАРЯДКИ ДО ЭТОЙ МИНУТЫ. Поэтому
// одну и ту же энергию можно набрать хоть быстро в конце, хоть понемногу
// заранее — но накопитель не бездонный: всё, что не влезло, теряется.
//
// Скрытой информации в волне нет вообще: удары и их сила напечатаны на
// таймлайне, накопление считается на глазах. Соревнование идёт не со
// незнанием, а за минимальное число плиток.
//
// Никаких импортов React/DOM.

export interface Hit {
    /** Минута удара, 1..minutes. */
    minute: number;
    /** Сила удара. */
    damage: number;
    label: string;
}

export interface WaveSpec {
    level_id: string;
    title: string;
    tier: number;
    story: string;
    /** Длительность волны в минутах. */
    minutes: number;
    /** Сколько плиток влезает в одну минуту. */
    perMinute: number;
    /** Ёмкость накопителя: больше него запас не держится. */
    capacity: number;
    /** Сколько плиток выдано на волну. */
    budget: number;
    hits: Hit[];
}

export interface Wave extends WaveSpec {
    /** Суммарный урон за волну. */
    totalDamage: number;
    /** Минимальное число плиток, которым волна проходится без пробоя. */
    par: number;
}

export interface Breach {
    minute: number;
    damage: number;
    /** Сколько запаса было в момент удара. */
    available: number;
    /** Сколько урона прошло в базу. */
    leak: number;
}

export interface WaveOutcome {
    /** Запас после зарядки минуты m, но ДО удара. Индекс 0 — начало волны. */
    chargedAt: number[];
    /** Запас на конец минуты m, уже после удара. */
    storedAt: number[];
    /** Сколько плиток не влезло в накопитель. */
    overflow: number;
    /** Сколько урона прошло в базу. */
    leak: number;
    breaches: Breach[];
    used: number;
}

export const damageAt = (wave: WaveSpec, minute: number): number =>
    wave.hits.find((hit) => hit.minute === minute)?.damage ?? 0;

export const hitAt = (wave: WaveSpec, minute: number): Hit | undefined =>
    wave.hits.find((hit) => hit.minute === minute);

/**
 * Прокрутка волны. Каждая минута: сначала заряд (излишек сверх ёмкости
 * теряется), потом удар. Пробой не останавливает волну — щит просто обнуляется,
 * и дальше всё считается честно.
 */
/**
 * Порядок внутри минуты — заряд, потом урон (см. simulate). Фраза общая для
 * вводной, игрового поля и проводки первого хода, чтобы они не расходились.
 */
export const CHARGE_RULE =
    'Заряд минуты удара успевает до урона: удар гасят все плитки до его минуты включительно.';

export const simulate = (wave: WaveSpec, tiles: readonly number[]): WaveOutcome => {
    const chargedAt = [0];
    const storedAt = [0];
    const breaches: Breach[] = [];
    let stored = 0;
    let overflow = 0;
    let leak = 0;

    for (let minute = 1; minute <= wave.minutes; minute += 1) {
        const raw = stored + (tiles[minute - 1] ?? 0);
        const charged = Math.min(wave.capacity, raw);
        overflow += raw - charged;
        chargedAt.push(charged);

        const damage = damageAt(wave, minute);
        if (damage > 0 && charged < damage) {
            breaches.push({ minute, damage, available: charged, leak: damage - charged });
            leak += damage - charged;
        }
        stored = Math.max(0, charged - damage);
        storedAt.push(stored);
    }

    return {
        chargedAt, storedAt, overflow, leak, breaches,
        used: tiles.reduce((sum, value) => sum + value, 0),
    };
};

/**
 * Минимальное число плиток, которым волна проходится без пробоя. Динамика по
 * состоянию (минута, запас): состояний мало, перебор точный.
 * Infinity — волна непроходима вовсе.
 */
export const minimumTiles = (wave: WaveSpec): number => {
    let dp = new Array<number>(wave.capacity + 1).fill(Infinity);
    dp[0] = 0;

    for (let minute = 1; minute <= wave.minutes; minute += 1) {
        const damage = damageAt(wave, minute);
        const next = new Array<number>(wave.capacity + 1).fill(Infinity);
        for (let stored = 0; stored <= wave.capacity; stored += 1) {
            if (dp[stored] === Infinity) continue;
            for (let put = 0; put <= wave.perMinute; put += 1) {
                const charged = Math.min(wave.capacity, stored + put);
                if (damage > charged) continue; // пробой — такой путь не рассматриваем
                const after = charged - damage;
                next[after] = Math.min(next[after], dp[stored] + put);
            }
        }
        dp = next;
    }
    return Math.min(...dp);
};

/** Разложить плитки как можно раньше, забивая минуты до отказа. */
export const frontLoaded = (wave: WaveSpec, total: number): number[] => {
    const tiles = new Array<number>(wave.minutes).fill(0);
    let left = total;
    for (let index = 0; index < wave.minutes && left > 0; index += 1) {
        tiles[index] = Math.min(wave.perMinute, left);
        left -= tiles[index];
    }
    return tiles;
};

/**
 * Сборка волны со всеми проверками честности. Падаем громко здесь, а не даём
 * игроку упереться в волну, которую нельзя пройти.
 */
export const buildWave = (spec: WaveSpec): Wave => {
    const where = `Волна «${spec.title}» (${spec.level_id})`;

    if (spec.minutes < 2) throw new Error(`${where}: волна короче двух минут.`);
    if (spec.perMinute < 1) throw new Error(`${where}: в минуту не влезает ни одной плитки.`);
    if (spec.hits.length === 0) throw new Error(`${where}: ударов нет — защищать нечего.`);

    let previous = 0;
    for (const hit of spec.hits) {
        if (!Number.isInteger(hit.minute) || hit.minute < 1 || hit.minute > spec.minutes) {
            throw new Error(`${where}: удар на ${hit.minute}-й минуте вне волны.`);
        }
        if (hit.minute <= previous) throw new Error(`${where}: удары идут не по порядку.`);
        previous = hit.minute;
        if (!Number.isInteger(hit.damage) || hit.damage < 1) {
            throw new Error(`${where}: сила удара ${hit.damage} — нужна целая и положительная.`);
        }
        if (hit.damage > spec.capacity) {
            throw new Error(
                `${where}: удар «${hit.label}» на ${hit.damage} сильнее ёмкости накопителя `
                + `(${spec.capacity}) — столько запаса не удержать в принципе.`,
            );
        }
    }

    const par = minimumTiles(spec);
    if (par === Infinity) throw new Error(`${where}: волна непроходима — щит не успевает зарядиться.`);

    const totalDamage = spec.hits.reduce((sum, hit) => sum + hit.damage, 0);
    if (par !== totalDamage) {
        // Плитка поглощает ровно единицу урона, значит меньше суммы урона не
        // обойтись никогда. Если оптимум ВЫШЕ — волна заставляет терять энергию
        // впустую, и «сколько плиток нужно» перестаёт читаться с таймлайна.
        throw new Error(
            `${where}: оптимум ${par} плиток при суммарном уроне ${totalDamage} — `
            + 'волна вынуждает терять энергию впустую.',
        );
    }

    if (spec.budget <= par) {
        throw new Error(`${where}: выдано ${spec.budget} плиток при оптимуме ${par} — ошибиться негде.`);
    }

    // Играбельность: на тирах со второго «залей всё с первой минуты» обязано
    // проваливаться, иначе думать над раскладкой незачем.
    if (spec.tier >= 2) {
        const naive = simulate(spec, frontLoaded(spec, par));
        if (naive.leak === 0) {
            throw new Error(
                `${where}: раскладка «всё с первой минуты» проходит волну за те же ${par} плиток — `
                + 'ёмкость накопителя ни на что не влияет.',
            );
        }
    }

    return { ...spec, totalDamage, par };
};
