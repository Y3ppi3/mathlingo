// src/games/convergenceSolitaire/decks.ts
//
// Колоды «Раскладки сходимости» и главная величина игры — НА КАКОЙ КАРТЕ ОТВЕТ
// СТАНОВИТСЯ ОПРЕДЕЛЁННЫМ.
//
// По конечному числу карт сходимость ряда доказать нельзя — это правда, и игра
// её не прячет. Зато можно честно посчитать другое: колода берётся из
// объявленного набора семейств, и как только все колоды с ПРОТИВОПОЛОЖНЫМ
// ответом перестали совпадать с открытыми картами, ответ определён. Раньше этой
// карты ответить нельзя иначе как угадав — и игра так и скажет, показав ту
// самую колоду-двойника.
//
// Набор семейств объявлен игроку целиком (геометрические, p-ряды с ЦЕЛЫМ p,
// знакочередующиеся варианты того же, постоянные). Без этого уговора задача не
// имела бы решения: 1, 3/4 — это и геометрическая с множителем 3/4, и p-ряд с
// нецелым p ≈ 0,415, а ответы у них разные.
//
// Никаких импортов React/DOM.
import { eq, format, frac, isExact, lessThanOne, mul, powFrac, type Fraction } from './fraction';

export type Verdict = 'converges' | 'diverges';

export type DeckSpec =
    | {
        id: string; label: string; kind: 'geometric';
        /** Первая карта. */
        first: Fraction;
        /** Во сколько раз каждая следующая отличается от предыдущей. */
        ratio: Fraction;
    }
    | {
        id: string; label: string; kind: 'power';
        /** Общий множитель перед 1/(n+offset)^power. */
        scale: Fraction;
        /** Сдвиг номера: 1 даёт «хвост» ряда, начинающийся со второго члена. */
        offset: number;
        /** Целая степень p. */
        power: number;
        /** Чередуются ли знаки. */
        alternating: boolean;
    }
    | { id: string; label: string; kind: 'constant'; value: Fraction };

/** Карта номер n (нумерация с единицы). */
export const termOf = (deck: DeckSpec, n: number): Fraction => {
    if (n < 1 || !Number.isInteger(n)) throw new Error(`карта ${n} не существует`);
    switch (deck.kind) {
        case 'geometric':
            return mul(deck.first, powFrac(deck.ratio, n - 1));
        case 'constant':
            return deck.value;
        case 'power': {
            const base = powFrac(frac(n + deck.offset), deck.power);
            const value = mul(deck.scale, frac(base.den, base.num));
            return deck.alternating && n % 2 === 0 ? mul(value, frac(-1)) : value;
        }
    }
};

/**
 * Сходится ли ряд из этой колоды. Всё — школьные критерии, ничего численного:
 * геометрический сходится при |q| < 1; p-ряд при p ≥ 2, а при p = 1 расходится
 * (гармонический) — но знакочередующийся с убывающими к нулю модулями сходится
 * по Лейбницу; постоянный ненулевой расходится.
 */
export const verdictOf = (deck: DeckSpec): Verdict => {
    switch (deck.kind) {
        case 'geometric':
            return lessThanOne(deck.ratio) ? 'converges' : 'diverges';
        case 'constant':
            return 'diverges';
        case 'power':
            if (deck.power >= 2) return 'converges';
            if (deck.power === 1) return deck.alternating ? 'converges' : 'diverges';
            return 'diverges';
    }
};

const geo = (id: string, label: string, first: Fraction, ratio: Fraction): DeckSpec =>
    ({ id, label, kind: 'geometric', first, ratio });

const pow = (
    id: string, label: string, power: number,
    options: { scale?: Fraction; offset?: number; alternating?: boolean } = {},
): DeckSpec => ({
    id, label, kind: 'power', power,
    scale: options.scale ?? frac(1),
    offset: options.offset ?? 0,
    alternating: options.alternating ?? false,
});

/**
 * Все колоды, которые игра может сдать. Набор конечен и объявлен игроку — на
 * этом уговоре и держится «ответ определён с такой-то карты».
 */
export const POOL: DeckSpec[] = [
    geo('geo-half', 'геометрическая с множителем 1/2', frac(1), frac(1, 2)),
    geo('geo-third', 'геометрическая с множителем 1/3', frac(1), frac(1, 3)),
    geo('geo-2-3', 'геометрическая с множителем 2/3', frac(1), frac(2, 3)),
    geo('geo-3-4', 'геометрическая с множителем 3/4', frac(1), frac(3, 4)),
    geo('geo-grow', 'геометрическая с множителем 3/2', frac(1), frac(3, 2)),
    geo('geo-half-tail', 'геометрическая от 1/2 с множителем 1/2', frac(1, 2), frac(1, 2)),
    geo('geo-2-3-tail', 'геометрическая от 1/2 с множителем 2/3', frac(1, 2), frac(2, 3)),
    pow('harm', 'гармоническая', 1),
    pow('harm-tail', 'хвост гармонической', 1, { offset: 1 }),
    pow('p2', 'p-ряд со степенью 2', 2),
    pow('p3', 'p-ряд со степенью 3', 3),
    pow('alt-harm', 'знакочередующаяся гармоническая', 1, { alternating: true }),
    pow('alt-p2', 'знакочередующийся p-ряд со степенью 2', 2, { alternating: true }),
    { id: 'const-one', label: 'постоянная', kind: 'constant', value: frac(1) },
];

/**
 * Первые карты колоды строкой — чтобы показать её игроку в разборе, не
 * переписывая примеры руками рядом с названием.
 */
export const sampleOf = (deck: DeckSpec, count = 4): string =>
    `${Array.from({ length: count }, (_, i) => format(termOf(deck, i + 1))).join(', ')} …`;

export const deckById = (id: string): DeckSpec | undefined => POOL.find((deck) => deck.id === id);

/** Насколько глубоко смотрим вперёд, сравнивая колоды между собой. */
export const HORIZON = 12;

/**
 * Номер первой карты, на которой колоды расходятся. HORIZON + 1 означает
 * «на всём обозримом отрезке одинаковы».
 */
export const firstDifference = (a: DeckSpec, b: DeckSpec, horizon = HORIZON): number => {
    for (let n = 1; n <= horizon; n += 1) {
        if (!eq(termOf(a, n), termOf(b, n))) return n;
    }
    return horizon + 1;
};

export interface Twin {
    deck: DeckSpec;
    /** Карта, на которой двойник наконец расходится с нашей колодой. */
    at: number;
}

/**
 * Колода с противоположным ответом, которая держится похожей дольше всех.
 * Именно она и определяет, когда ответ становится определённым, — и именно её
 * игра показывает тому, кто ответил раньше времени.
 */
export const twinOf = (deck: DeckSpec, pool: DeckSpec[] = POOL): Twin => {
    const verdict = verdictOf(deck);
    let best: Twin | null = null;
    for (const other of pool) {
        if (verdictOf(other) === verdict) continue;
        const at = firstDifference(deck, other);
        if (!best || at > best.at) best = { deck: other, at };
    }
    if (!best) throw new Error(`для колоды «${deck.id}» нет ни одной колоды с другим ответом`);
    return best;
};

/**
 * Карта, начиная с которой ответ определён: та, на которой отпал последний
 * двойник с противоположным ответом.
 */
export const parFor = (deck: DeckSpec, pool: DeckSpec[] = POOL): number => twinOf(deck, pool).at;

/** Все ли карты колоды считаются точно на нужную глубину. */
export const isExactUpTo = (deck: DeckSpec, cards: number): boolean => {
    for (let n = 1; n <= cards; n += 1) {
        if (!isExact(termOf(deck, n))) return false;
    }
    return true;
};
