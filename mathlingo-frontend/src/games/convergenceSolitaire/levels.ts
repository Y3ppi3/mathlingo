// src/games/convergenceSolitaire/levels.ts
//
// Пять раскладок. Прогрессия по разделу 3 роадмапа, переложенная на форму
// «сколько карт нужно»:
//   тир 1 — по одной раздаче, подписано отношение соседних карт и прямо сказано
//           «ещё не ясно»: игрок учится видеть момент, когда ответ определился;
//   тир 2 — подсказки сняты, по две раздачи: знак решает всё (знакочередующаяся
//           гармоническая против гармонической) и степени;
//   тир 3 — три раздачи подряд без подсказок.
//
// Тир 4 роадмапа (скрытый показатель p-ряда) и тир 5 («слепой хвост») сам
// роадмап выносит за MVP — их здесь нет.
//
// Каждая раздача проверяется при импорте: колода из объявленного набора, карты
// считаются точно, а ответ определяется раньше, чем кончится колода.
import { deckById, isExactUpTo, parFor, twinOf, verdictOf, type DeckSpec, type Twin, type Verdict } from './decks';

export interface DealSpec {
    /** id колоды из POOL. */
    deck: string;
    /** Сколько карт в раздаче можно открыть. */
    cards: number;
}

export interface Deal {
    deck: DeckSpec;
    cards: number;
    verdict: Verdict;
    /** Карта, с которой ответ определён. */
    par: number;
    /** Колода с противоположным ответом, похожая дольше всех. */
    twin: Twin;
}

export interface SolitaireLevelSpec {
    level_id: string;
    title: string;
    tier: number;
    story: string;
    /** Подписывать ли отношение соседней карты к предыдущей (тир 1). */
    showRatio: boolean;
    /** Говорить ли прямо «ответ ещё не определён» (тир 1). */
    showAmbiguityHint: boolean;
    deals: DealSpec[];
}

export interface SolitaireLevel extends Omit<SolitaireLevelSpec, 'deals'> {
    deals: Deal[];
}

const SPECS: SolitaireLevelSpec[] = [
    {
        level_id: 'cs-1',
        title: 'Ещё не ясно',
        tier: 1,
        story: 'Первая карта ничего не решает. Открывайте по одной, пока ответ не станет определённым — и ни картой дальше.',
        showRatio: true,
        showAmbiguityHint: true,
        deals: [{ deck: 'harm', cards: 5 }],
    },
    {
        level_id: 'cs-2',
        title: 'Та же двойка',
        tier: 1,
        story: 'Начало ровно такое же, как в прошлой раскладке. А ответ — другой.',
        showRatio: true,
        showAmbiguityHint: true,
        deals: [{ deck: 'geo-half', cards: 5 }],
    },
    {
        level_id: 'cs-3',
        title: 'Знак решает',
        tier: 2,
        story: 'Подсказок больше нет. Две раздачи: в одной всё дело в знаке, в другой — в том, как медленно убывают карты.',
        showRatio: false,
        showAmbiguityHint: false,
        deals: [
            { deck: 'alt-harm', cards: 5 },
            { deck: 'harm-tail', cards: 5 },
        ],
    },
    {
        level_id: 'cs-4',
        title: 'Степени',
        tier: 2,
        story: 'Карты убывают быстро — но насколько быстро, и хватает ли этого?',
        showRatio: false,
        showAmbiguityHint: false,
        deals: [
            { deck: 'p2', cards: 5 },
            { deck: 'geo-2-3-tail', cards: 5 },
        ],
    },
    {
        level_id: 'cs-5',
        title: 'Вслепую',
        tier: 3,
        story: 'Три раздачи подряд, ничего не подписано. Считайте отношения сами.',
        showRatio: false,
        showAmbiguityHint: false,
        deals: [
            { deck: 'geo-3-4', cards: 5 },
            { deck: 'const-one', cards: 5 },
            { deck: 'p3', cards: 5 },
        ],
    },
];

const buildDeal = (spec: DealSpec, where: string): Deal => {
    const deck = deckById(spec.deck);
    if (!deck) throw new Error(`${where}: колоды «${spec.deck}» нет в наборе.`);
    if (!isExactUpTo(deck, spec.cards)) {
        throw new Error(`${where}: карты колоды «${spec.deck}» перестают считаться точно.`);
    }

    const par = parFor(deck);
    if (par < 1) throw new Error(`${where}: у колоды «${spec.deck}» не считается момент определённости.`);
    if (par >= spec.cards) {
        throw new Error(
            `${where}: ответ по колоде «${spec.deck}» определяется только на ${par}-й карте `
            + `из ${spec.cards} — перестраховаться будет негде.`,
        );
    }

    return { deck, cards: spec.cards, verdict: verdictOf(deck), par, twin: twinOf(deck) };
};

const buildLevel = (spec: SolitaireLevelSpec): SolitaireLevel => {
    const where = `Раскладка «${spec.title}» (${spec.level_id})`;
    if (spec.deals.length === 0) throw new Error(`${where}: ни одной раздачи.`);
    if (new Set(spec.deals.map((deal) => deal.deck)).size !== spec.deals.length) {
        throw new Error(`${where}: одна и та же колода сдана дважды.`);
    }
    return { ...spec, deals: spec.deals.map((deal) => buildDeal(deal, where)) };
};

export const CONVERGENCE_SOLITAIRE_LEVELS: SolitaireLevel[] = SPECS.map(buildLevel);

export const getLevelById = (levelId: string): SolitaireLevel | undefined =>
    CONVERGENCE_SOLITAIRE_LEVELS.find((level) => level.level_id === levelId);

export { SPECS as CONVERGENCE_SOLITAIRE_SPECS, buildLevel };
