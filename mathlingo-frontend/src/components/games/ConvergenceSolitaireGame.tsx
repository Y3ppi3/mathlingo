// src/components/games/ConvergenceSolitaireGame.tsx
//
// UI «Раскладки сходимости». Игрок открывает карты-члены ряда по одной и в
// какой-то момент говорит «сходится» или «расходится». Три звезды — ровно на
// той карте, где ответ становится определённым: ни раньше (это было бы
// угадыванием), ни позже (лишняя перестраховка).
//
// Набор семейств колод показан прямо в игре и не прячется: без этого уговора
// задача не имела бы решения — по конечному числу карт сходимость не доказать.
//
// Подсказка «ещё не ясно» есть только на первом тире. Если показывать её всегда,
// игра превращается в «жми, пока подсказка не исчезнет».
//
// Вся математика — в чистом src/games/convergenceSolitaire. Компонент не ходит в API.
import { useRef, useState } from 'react';
import { useRulesDialog } from '../../hooks/useRulesDialog';
import { format, toNumber } from '../../games/convergenceSolitaire/fraction';
import { sampleOf, termOf } from '../../games/convergenceSolitaire/decks';
import type { Deal, SolitaireLevel } from '../../games/convergenceSolitaire/levels';
import {
    allAnswered, allCorrect, answer, createRun, deviationFor, isCorrect, openCards, openNext,
    partialSums, starsForRun, totalDeviation, wasGuess,
    type SolitaireRun,
} from '../../games/convergenceSolitaire/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';

export interface SolitaireRunResult {
    stars: 1 | 2 | 3;
    deviation: number;
    deals: number;
    timeMs: number;
}

interface ConvergenceSolitaireGameProps {
    level: SolitaireLevel;
    bestStars?: number;
    hasNextLevel?: boolean;
    onAnswer?: (deckId: string, verdict: string, opened: number) => void;
    onComplete?: (result: SolitaireRunResult) => void;
    onExit?: (finished: boolean) => void;
    onNextLevel?: () => void;
    onRestart?: () => void;
}

// Вводный экран показываем один раз за сессию, а не на каждую раскладку.
let introSeenThisSession = false;

const starRow = (stars: number) => `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

const dec = (value: number) => value.toFixed(2).replace('.', ',');

const cardWord = (n: number) => {
    const tail = n % 10;
    if (n % 100 >= 11 && n % 100 <= 14) return 'карт';
    if (tail === 1) return 'карте';
    if (tail >= 2 && tail <= 4) return 'картах';
    return 'картах';
};

const VERDICT_WORD = { converges: 'сходится', diverges: 'расходится' } as const;

const FAMILIES = [
    ['Геометрическая', 'каждая следующая в одно и то же число раз больше или меньше. Сходится, если этот множитель по модулю меньше единицы.'],
    ['p-ряд 1/nᵖ с целым p', 'сходится при p ≥ 2 и расходится при p = 1 — это гармонический ряд.'],
    ['Знакочередующийся вариант того же', 'если модули убывают к нулю, ряд сходится. Даже гармонический.'],
    ['Постоянная', 'карты не меняются — сумма растёт без остановки.'],
];

const ConvergenceSolitaireGame = ({
    level, bestStars, hasNextLevel,
    onAnswer, onComplete, onExit, onNextLevel, onRestart,
}: ConvergenceSolitaireGameProps) => {
    const [run, setRun] = useState<SolitaireRun>(() => createRun(level));
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const rulesRef = useRulesDialog(showIntro, () => dismissIntro(), { modal: false });

    const startRef = useRef<number>(Date.now());
    const reportedRef = useRef(false);
    // Рекорд на момент входа: сохранение результата обновляет bestStars ещё до
    // отрисовки итога, и сравнение с живым значением всегда было бы ложным.
    const bestAtStart = useRef(bestStars ?? 0);

    const finished = allAnswered(run);
    const stars = starsForRun(level, run);

    const handleOpen = (index: number) => {
        const next = openNext(level, run, index);
        if (next !== run) setRun(next);
    };

    const handleAnswer = (index: number, verdict: 'converges' | 'diverges') => {
        const next = answer(level, run, index, verdict);
        if (next === run) return;
        setRun(next);
        onAnswer?.(level.deals[index].deck.id, verdict, next.deals[index].opened);

        if (!allAnswered(next) || reportedRef.current) return;
        const earned = starsForRun(level, next);
        if (earned === 0) return;
        reportedRef.current = true;
        onComplete?.({
            stars: earned,
            deviation: totalDeviation(level, next),
            deals: level.deals.length,
            timeMs: Date.now() - startRef.current,
        });
    };

    const handleRestart = () => {
        reportedRef.current = false;
        startRef.current = Date.now();
        bestAtStart.current = bestStars ?? 0;
        setRun(createRun(level));
        onRestart?.();
    };

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startRef.current = Date.now(); // не штрафуем время за чтение правил
    };

    // — Вводный экран —
    if (showIntro) {
        return (
            <div ref={rulesRef} role="region" aria-label="Как играть" tabIndex={-1} data-rules-root className="card-soft p-6 sm:p-8 focus:outline-none">
                <div className="brand-icon-badge mb-4">🃏</div>
                <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white">Раскладка сходимости</h2>
                <p className="mt-2 text-gray-600 dark:text-gray-300">
                    Карты колоды — это члены ряда, а стопка перед вами — их сумма.
                    Открывайте по одной и скажите, сходится сумма к чему-то конечному или
                    растёт без остановки.
                </p>

                <div className="mt-5 rounded-2xl border-2 border-feather bg-feather/10 p-4">
                    <div className="text-xs font-bold uppercase tracking-wider text-feather-shade dark:text-feather">
                        Честный уговор
                    </div>
                    <p className="mt-1 font-bold text-gray-800 dark:text-gray-100">
                        По нескольким картам сходимость доказать нельзя — поэтому набор
                        семейств объявлен заранее и целиком.
                    </p>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                        Ответ становится определённым в тот момент, когда все колоды с
                        противоположным ответом перестали совпадать с открытыми картами.
                        Ровно на этой карте — три звезды.
                    </p>
                </div>

                <ul className="mt-5 space-y-2 text-sm text-gray-700 dark:text-gray-300">
                    {FAMILIES.map(([name, rule]) => (
                        <li key={name} className="flex gap-3">
                            <span className="text-lg leading-none">🂠</span>
                            <span><b>{name}</b> — {rule}</span>
                        </li>
                    ))}
                </ul>

                <div className="mt-5 rounded-2xl border-2 border-fox bg-fox/10 p-4 text-sm text-gray-700 dark:text-gray-200">
                    <b>Главная ловушка темы:</b> то, что карты становятся всё меньше, ещё
                    ничего не обещает. У 1, 1/2, 1/3, 1/4… карты стремятся к нулю, а сумма
                    растёт без предела.
                </div>

                {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                <div className="mt-4">
                    <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                    <FirstMoveSteps gameId="convergence_solitaire" />
                </div>

                <TeachesNote gameId="convergence_solitaire" />

                <IntroActions>
                    <button
                        type="button"
                        onClick={dismissIntro}
                        className="btn-3d w-full bg-macaw hover:brightness-105 border-macaw-shade text-white focus-visible:ring-macaw-light"
                    >
                        Понятно, к картам
                    </button>
                </IntroActions>
            </div>
        );
    }

    const DealCard = ({ deal, index }: { deal: Deal; index: number }) => {
        const state = run.deals[index];
        const answered = state.verdict !== null;
        const cards = openCards(deal, state);
        const sums = partialSums(deal, state);
        const maxSum = Math.max(...sums.map((sum) => Math.abs(toNumber(sum))), 1e-9);
        const correct = isCorrect(deal, state);
        const guessed = wasGuess(deal, state);
        const deviation = deviationFor(deal, state);

        return (
            <div className="card-soft p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-brand">
                        Раздача {index + 1}
                    </div>
                    <div className="text-xs font-bold text-gray-400 dark:text-gray-500">
                        открыто {state.opened} из {deal.cards}
                    </div>
                </div>

                {/* карты */}
                <div className="mt-3 flex flex-wrap gap-2">
                    {Array.from({ length: deal.cards }, (_, i) => {
                        const open = i < state.opened;
                        return (
                            <div
                                key={i}
                                className={`h-14 w-[3.25rem] sm:w-16 rounded-xl border-2 flex items-center justify-center font-extrabold tabular-nums ${
                                    open
                                        ? 'border-macaw bg-macaw/10 text-gray-900 dark:text-white'
                                        : 'border-dashed border-gray-200 dark:border-gray-700 text-gray-300 dark:text-gray-600'
                                }`}
                            >
                                {open ? format(termOf(deal.deck, i + 1)) : '?'}
                            </div>
                        );
                    })}
                </div>

                {/* стопка */}
                <div className="mt-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                        стопка — сумма открытых карт
                    </div>
                    <div className="mt-1 flex flex-wrap gap-2">
                        {sums.map((sum, i) => (
                            <div key={i} className="w-[3.25rem] sm:w-16">
                                <div className="h-8 flex items-end">
                                    <div
                                        className="w-full rounded-t bg-feather/60"
                                        style={{ height: `${Math.max(4, (Math.abs(toNumber(sum)) / maxSum) * 32)}px` }}
                                    />
                                </div>
                                <div className="text-center text-[11px] font-bold tabular-nums text-gray-600 dark:text-gray-300">
                                    {dec(toNumber(sum))}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* отношение соседних карт — только на первом тире */}
                {level.showRatio && (
                    <div className="mt-2 flex flex-wrap gap-2">
                        {cards.map((card, i) => (
                            <div key={i} className="w-[3.25rem] sm:w-16 text-center text-[11px] font-bold tabular-nums text-macaw">
                                {i === 0 ? '—' : dec(toNumber(card) / toNumber(cards[i - 1]))}
                            </div>
                        ))}
                        <div className="text-[11px] font-bold text-gray-400 dark:text-gray-500 self-center">
                            ← во сколько раз меньше предыдущей
                        </div>
                    </div>
                )}

                {/* решение */}
                {!answered ? (
                    <div className="mt-4 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
                        <button
                            type="button"
                            disabled={state.opened >= deal.cards}
                            aria-label={`Раздача ${index + 1}: открыть ещё`}
                            onClick={() => handleOpen(index)}
                            className="btn-3d h-11 px-1 sm:px-3 text-xs sm:text-sm bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 disabled:opacity-40 focus-visible:ring-gray-400"
                        >
                            Открыть ещё
                        </button>
                        <button
                            type="button"
                            aria-label={`Раздача ${index + 1}: сходится`}
                            onClick={() => handleAnswer(index, 'converges')}
                            className="btn-3d h-11 px-1 sm:px-3 text-xs sm:text-sm bg-feather hover:brightness-105 border-feather-shade text-white focus-visible:ring-feather-light"
                        >
                            Сходится
                        </button>
                        <button
                            type="button"
                            aria-label={`Раздача ${index + 1}: расходится`}
                            onClick={() => handleAnswer(index, 'diverges')}
                            className="btn-3d h-11 px-1 sm:px-3 text-xs sm:text-sm bg-fox hover:brightness-105 border-fox-shade text-white focus-visible:ring-bee"
                        >
                            Расходится
                        </button>
                    </div>
                ) : (
                    <div className={`mt-4 rounded-2xl border-2 p-4 ${
                        !correct
                            ? 'border-cardinal bg-cardinal/5'
                            : deviation === 0
                                ? 'border-feather bg-feather/10'
                                : 'border-macaw bg-macaw/10'
                    }`}>
                        <div className={`text-xs font-bold uppercase tracking-wider ${
                            !correct
                                ? 'text-cardinal'
                                : deviation === 0 ? 'text-feather-shade dark:text-feather' : 'text-macaw'
                        }`}>
                            {!correct
                                ? 'Ответ неверный'
                                : deviation === 0
                                    ? 'Ровно вовремя'
                                    : guessed ? 'Верно, но это была догадка' : 'Верно, но с перестраховкой'}
                        </div>
                        <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
                            Это <b>{deal.deck.label}</b> ({sampleOf(deal.deck)}). Такой ряд{' '}
                            <b>{VERDICT_WORD[deal.verdict]}</b>.
                        </p>
                        {guessed && correct && (
                            <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
                                На {state.opened} {cardWord(state.opened)} это ещё нельзя было знать:
                                {' '}точно так же выглядит <b>{deal.twin.deck.label}</b>
                                {' '}({sampleOf(deal.twin.deck)}), а она{' '}
                                {VERDICT_WORD[deal.verdict === 'converges' ? 'diverges' : 'converges']}.
                                {' '}Различает их только {deal.par}-я карта.
                            </p>
                        )}
                        {!guessed && deviation > 0 && correct && (
                            <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
                                Ответ был определён уже на {deal.par}-й карте: там отпала последняя
                                {' '}колода с другим ответом — <b>{deal.twin.deck.label}</b>.
                            </p>
                        )}
                        {!correct && (
                            <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
                                Не спутали ли с колодой <b>{deal.twin.deck.label}</b>
                                {' '}({sampleOf(deal.twin.deck)})? Она начинается так же, но{' '}
                                {VERDICT_WORD[deal.verdict === 'converges' ? 'diverges' : 'converges']}
                                {' '}— расходятся они только на {deal.par}-й карте.
                            </p>
                        )}
                    </div>
                )}

                {/* подсказка определённости — только на первом тире */}
                {level.showAmbiguityHint && !answered && (
                    <div className={`mt-3 rounded-2xl border-2 p-3 text-sm ${
                        state.opened < deal.par
                            ? 'border-fox bg-fox/10 text-gray-700 dark:text-gray-200'
                            : 'border-feather bg-feather/10 text-gray-700 dark:text-gray-200'
                    }`}>
                        {state.opened < deal.par
                            ? (
                                <>
                                    Ещё не ясно: так же начинается <b>{deal.twin.deck.label}</b>
                                    {' '}({sampleOf(deal.twin.deck)}), а ответ у неё другой.
                                </>
                            )
                            : <>Теперь ответ определён — других вариантов не осталось.</>}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="space-y-3 sm:space-y-5">
            {/* — Шапка — */}
            <div className="card-soft p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                            Тир {level.tier} · раздач {level.deals.length}
                        </div>
                        <h2 className="text-xl font-extrabold text-gray-900 dark:text-white">{level.title}</h2>
                        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{level.story}</p>
                    </div>
                    {/* «?» возвращает правила: интро здесь — отдельный экран, без кнопки его не перечитать. */}
                    <div className="ml-auto flex shrink-0 items-center gap-2">
                        {bestAtStart.current > 0 && (
                            <span className="text-sm font-bold text-bee" title="Ваш лучший результат">
                                рекорд {starRow(bestAtStart.current)}
                            </span>
                        )}
                        <button
                            type="button"
                            onClick={() => setShowIntro(true)}
                            aria-label="Как играть"
                            title="Как играть"
                            className="h-11 w-11 sm:h-8 sm:w-8 rounded-full border border-gray-200 dark:border-gray-700 text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand hover:border-brand transition-colors"
                        >
                            ?
                        </button>
                    </div>
                </div>
            </div>

            {/* Первая раздача и действие — до справки: на телефоне они должны быть на первом экране. */}
            <DealCard key={level.deals[0].deck.id} deal={level.deals[0]} index={0} />
            <FirstMoveHint gameId="convergence_solitaire" />

            {/* — Справка по семействам: без неё задача не имела бы решения — */}
            <div className="card-soft p-4">
                <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                    какие колоды бывают в игре
                </div>
                <ul className="mt-2 space-y-1 text-xs text-gray-600 dark:text-gray-300">
                    {FAMILIES.map(([name, rule]) => (
                        <li key={name}><b className="text-gray-800 dark:text-gray-100">{name}</b> — {rule}</li>
                    ))}
                </ul>
            </div>

            {level.deals.slice(1).map((deal, i) => (
                <DealCard key={deal.deck.id} deal={deal} index={i + 1} />
            ))}

            {/* — Итог — */}
            {finished && (
                <div className="card-soft p-6">
                    <div className={`text-3xl ${stars > 0 ? 'text-bee' : 'text-gray-300 dark:text-gray-600'}`}>
                        {starRow(stars)}
                    </div>
                    <h3 className="mt-2 text-xl font-extrabold text-gray-900 dark:text-white">
                        {!allCorrect(level, run)
                            ? 'Не всё угадано'
                            : totalDeviation(level, run) === 0
                                ? 'Каждый ответ ровно вовремя!'
                                : 'Раскладка разобрана'}
                    </h3>
                    <p className="mt-1 text-gray-600 dark:text-gray-300">
                        {!allCorrect(level, run)
                            ? 'Разбор по каждой раздаче — выше. Колоды, которые начинаются одинаково, а кончаются по-разному, стоит запомнить.'
                            : totalDeviation(level, run) === 0
                                ? 'Ни одной лишней карты и ни одной догадки.'
                                : `Суммарный промах — ${totalDeviation(level, run)} по картам. Ответ определён ровно тогда, когда отпадает последняя колода с другим ответом.`}
                    </p>

                    {stars > 0 && stars > bestAtStart.current && (
                        <p className="mt-2 font-bold text-feather-shade dark:text-feather">Новый личный рекорд!</p>
                    )}

                    <div className="mt-5 flex flex-wrap gap-3">
                        {hasNextLevel && allCorrect(level, run) && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d bg-macaw hover:brightness-105 border-macaw-shade text-white text-sm focus-visible:ring-macaw-light"
                            >
                                Следующая раскладка
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={handleRestart}
                            className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm focus-visible:ring-brand-light"
                        >
                            Ещё раз
                        </button>
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm focus-visible:ring-gray-400"
                        >
                            Ко всем раскладкам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ConvergenceSolitaireGame;
