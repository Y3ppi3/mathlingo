// src/components/games/BasisEmpireGame.tsx
//
// UI сборки заказа в «Империи базисов». Игрок берёт цех с полки и выбирает,
// в какое место конвейера его поставить, — и видит, к какому выходу приведёт
// каждое место ДО того, как потратит ход.
//
// Живое превью позиций — сознательное решение, а не удобство: пока игрок не
// видит, что вставка «до» и «после» даёт разный результат, некоммутативность
// остаётся словом из учебника. Цена у перебора при этом есть — считается
// каждый ход, включая снятие (см. комментарий в engine.ts).
//
// Открытый вопрос №5 роадмапа («показывать ли сырые матрицы») решён тумблером
// — как «показать векторы» в «Рецепте ранга»: по умолчанию цех подан тем, что
// он ДЕЛАЕТ, а матрица открывается по желанию.
//
// Вся математика — в src/games/basisEmpire и src/games/matrix. Компонент не
// ходит в API сам.
import { useRef, useState } from 'react';
import { useRulesDialog } from '../../hooks/useRulesDialog';
import { frFormat, frToNumber } from '../../games/matrix/fraction';
import {
    availableWorkshops, createRun, freeSlots, insertPreview, insertWorkshop, removeAt,
    starsForRun, type OrderRun,
} from '../../games/basisEmpire/engine';
import type { Order } from '../../games/basisEmpire/orders';
import { chainOutputNumbers } from '../../games/basisEmpire/economy';
import { RESOURCES, workshopById } from '../../games/basisEmpire/workshops';
import { FirstMoveHint, FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';

export interface OrderRunResult {
    orderId: string;
    stars: number;
    moves: number;
    par: number;
    reward: number;
    timeMs: number;
}

interface BasisEmpireGameProps {
    order: Order;
    bestStars?: number;
    hasNextLevel?: boolean;
    onMove?: (kind: 'insert' | 'remove') => void;
    onComplete?: (result: OrderRunResult) => void;
    onExit?: (finished: boolean) => void;
    onNextLevel?: () => void;
    onRestart?: () => void;
}

// Вводный экран показываем один раз за сессию, а не на каждый заказ.
let introSeenThisSession = false;

// Полные имена классов, а не `text-${tone}`: Tailwind собирает CSS
// сканированием исходников, склеенное на лету имя в сборку не попадёт.
const TONE_TEXT: Record<string, string> = {
    bee: 'text-bee',
    macaw: 'text-macaw',
    brand: 'text-brand',
};

const starRow = (stars: number) => `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

/** Строка ресурсов «⛁ 8 · 💠 10 · ✦ 1». target задан — подсвечиваем совпадения. */
const ResourceRow = ({ values, target, muted = false }: {
    values: number[]; target?: number[]; muted?: boolean;
}) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
        {values.map((value, i) => {
            const matched = target !== undefined && value === target[i];
            return (
                <span key={RESOURCES[i].name} className="flex items-center gap-1 text-sm font-extrabold">
                    <span className={muted ? 'text-gray-300 dark:text-gray-600' : TONE_TEXT[RESOURCES[i].tone]}>
                        {RESOURCES[i].icon}
                    </span>
                    <span className={
                        muted ? 'text-gray-400 dark:text-gray-500'
                            : target === undefined ? 'text-gray-700 dark:text-gray-200'
                                : matched ? 'text-feather-shade dark:text-feather'
                                    : 'text-gray-400 dark:text-gray-500'
                    }>
                        {value}
                    </span>
                </span>
            );
        })}
    </div>
);

/** Матрица цеха в моноширинном виде — по тумблеру. */
const MatrixView = ({ workshopId }: { workshopId: string }) => (
    <div className="mt-2 inline-flex gap-1 rounded-lg bg-gray-50 dark:bg-gray-900/50 px-2 py-1 font-mono text-[10px] leading-tight text-gray-500 dark:text-gray-400">
        <span className="text-gray-300 dark:text-gray-600">(</span>
        <span className="tabular-nums">
            {workshopById(workshopId).matrix.map((row, i) => (
                <span key={i} className="block">{row.map(frFormat).join(' ')}</span>
            ))}
        </span>
        <span className="text-gray-300 dark:text-gray-600">)</span>
    </div>
);

const BasisEmpireGame = ({
    order, bestStars, hasNextLevel, onMove, onComplete, onExit, onNextLevel, onRestart,
}: BasisEmpireGameProps) => {
    const [run, setRun] = useState<OrderRun>(() => createRun(order));
    const [selected, setSelected] = useState<string | null>(null);
    const [showMatrices, setShowMatrices] = useState(false);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const rulesRef = useRulesDialog(showIntro, () => dismissIntro(), { modal: false });
    const startRef = useRef<number>(Date.now());
    const reportedRef = useRef(false);
    // Рекорд на момент входа: сохранение результата обновляет bestStars ещё до
    // отрисовки итога, и сравнение с живым значением всегда было бы ложным.
    const bestAtStart = useRef(bestStars ?? 0);

    const done = run.done;
    const current = chainOutputNumbers(run.chain);
    const shelf = availableWorkshops(run);

    const report = (next: OrderRun) => {
        if (!next.done || reportedRef.current) return;
        reportedRef.current = true;
        onComplete?.({
            orderId: order.spec.id,
            stars: starsForRun(next),
            moves: next.moves,
            par: order.par,
            reward: order.spec.reward,
            timeMs: Date.now() - startRef.current,
        });
    };

    const handleInsert = (position: number) => {
        if (selected === null) return;
        const next = insertWorkshop(run, selected, position);
        if (next === run) return;
        setSelected(null);
        setRun(next);
        onMove?.('insert');
        report(next);
    };

    const handleRemove = (position: number) => {
        const next = removeAt(run, position);
        if (next === run) return;
        setRun(next);
        onMove?.('remove');
        report(next);
    };

    const handleRestart = () => {
        reportedRef.current = false;
        startRef.current = Date.now();
        bestAtStart.current = bestStars ?? 0;
        setSelected(null);
        setRun(createRun(order));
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
                <div className="brand-icon-badge mb-4">🏭</div>
                <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white">Империя базисов</h2>
                <p className="mt-2 text-gray-600 dark:text-gray-300">
                    Сырьё идёт по конвейеру и проходит цеха один за другим. Каждый цех
                    что-то делает с ресурсами — а результат зависит от того, в каком
                    порядке они стоят.
                </p>

                <ul className="mt-5 space-y-3 text-sm text-gray-700 dark:text-gray-300">
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">🔀</span>
                        <span>
                            <b>Порядок решает.</b> Удвоить золото, а потом превратить его в
                            кристаллы — совсем не то же самое, что сделать это наоборот.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">👁</span>
                        <span>
                            <b>Смотрите до хода.</b> Выбрав цех, вы увидите, что получится
                            при каждом месте вставки. Считать в уме не обязательно —
                            но выбрать место всё равно придётся вам.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">🎯</span>
                        <span>
                            <b>Заказ закрыт,</b> когда выход конвейера совпал с тем, что
                            просит заказчик — до последней единицы.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">⭐</span>
                        <span>
                            <b>Три звезды</b> — если поставили всё сразу верно. Снять и
                            переставить цех можно всегда, это просто стоит ходов. Провалить
                            заказ нельзя.
                        </span>
                    </li>
                </ul>

                {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                <div className="mt-4">
                    <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                    <FirstMoveSteps gameId="basis_empire" />
                </div>

                <TeachesNote gameId="basis_empire" />

                <IntroActions>
                    <button
                        type="button"
                        onClick={dismissIntro}
                        className="btn-3d w-full bg-feather hover:brightness-105 border-feather-shade text-white focus-visible:ring-feather-light"
                    >
                        Понятно, к конвейеру
                    </button>
                </IntroActions>
            </div>
        );
    }

    return (
        <div className="space-y-5">
            {/* «?» возвращает правила. Интро у этой игры — отдельный экран, а не
                модалка поверх поля, поэтому без кнопки прочитать его второй раз
                было негде: закрыл — и всё. */}
            <div className="flex justify-end -mb-2">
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
            <FirstMoveHint gameId="basis_empire" />
            {/* — Шапка: заказ, цель, ходы — */}
            <div className="card-soft p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                            Заказ · {order.spec.slots} {order.spec.slots === 1 ? 'место' : 'места'}
                        </div>
                        <h2 className="text-xl font-extrabold text-gray-900 dark:text-white">{order.spec.title}</h2>
                    </div>
                    <div className="flex items-center gap-3">
                        {bestAtStart.current > 0 && (
                            <span className="text-sm font-bold text-bee" title="Ваш лучший результат">
                                рекорд {starRow(bestAtStart.current)}
                            </span>
                        )}
                        <button
                            type="button"
                            onClick={() => setShowMatrices((v) => !v)}
                            aria-pressed={showMatrices}
                            className={`rounded-xl border-2 px-3 py-1.5 text-xs font-bold transition-colors ${
                                showMatrices
                                    ? 'border-brand bg-brand/10 text-brand'
                                    : 'border-gray-200 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:border-brand'
                            }`}
                        >
                            {showMatrices ? '✓ матрицы видны' : 'показать матрицы'}
                        </button>
                    </div>
                </div>

                <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{order.spec.brief}</p>

                <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">ЗАКАЗЧИК ПРОСИТ</div>
                        <div className="mt-1">
                            <ResourceRow values={order.targetNumbers} />
                        </div>
                    </div>
                    <div>
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">СЕЙЧАС НА ВЫХОДЕ</div>
                        <div className="mt-1">
                            <ResourceRow values={current} target={order.targetNumbers} />
                        </div>
                    </div>
                    <div className="text-right">
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">ХОДЫ</div>
                        <div className={`mt-1 text-lg font-extrabold ${
                            run.moves <= order.par ? 'text-feather-shade dark:text-feather' : 'text-fox'
                        }`}>
                            {run.moves} <span className="text-xs font-bold text-gray-400">/ {order.par}</span>
                        </div>
                    </div>
                </div>
            </div>

            {/* — Конвейер — */}
            <div className="card-soft p-5">
                <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    Конвейер
                </div>

                <div className="mt-3 flex flex-wrap items-stretch gap-2">
                    <div className="flex items-center rounded-xl bg-gray-100 dark:bg-gray-700 px-3 text-xs font-bold text-gray-500 dark:text-gray-300">
                        вход
                    </div>

                    {Array.from({ length: run.chain.length + 1 }, (_, gap) => {
                        const workshop = gap < run.chain.length ? workshopById(run.chain[gap]) : null;
                        const canDrop = selected !== null && !done && freeSlots(run) > 0;
                        const preview = canDrop ? insertPreview(run, selected, gap).map(frToNumber) : null;

                        return (
                            <div key={gap} className="flex items-stretch gap-2">
                                {/* Щель для вставки: показывает выход, который получится здесь */}
                                {canDrop && (
                                    <button
                                        type="button"
                                        onClick={() => handleInsert(gap)}
                                        aria-label={`Поставить сюда: на выходе ${preview!
                                            .map((value, i) => `${RESOURCES[i].name} ${value}`).join(', ')}`}
                                        className="animate-pop-in flex w-28 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-brand bg-brand/5 px-2 py-2 transition-colors hover:bg-brand/15"
                                    >
                                        <span className="text-xs font-extrabold text-brand">сюда</span>
                                        {/* Предпросмотр выхода — с названиями: три голых числа
                                            через «/» не говорили, где золото, а где эссенция. */}
                                        <span data-testid="basis-slot-preview" className="mt-1 flex flex-col items-start text-[10px] font-bold tabular-nums text-gray-500 dark:text-gray-400">
                                            {preview!.map((value, i) => (
                                                <span key={RESOURCES[i].name} className="whitespace-nowrap">
                                                    <span className={TONE_TEXT[RESOURCES[i].tone]}>{RESOURCES[i].icon}</span>{' '}
                                                    {RESOURCES[i].name} {value}
                                                </span>
                                            ))}
                                        </span>
                                    </button>
                                )}

                                {workshop && (
                                    <div className="rounded-2xl border-2 border-feather bg-feather/10 px-3 py-2">
                                        <div className="flex items-center gap-2">
                                            <span className="text-lg">{workshop.icon}</span>
                                            <span className="text-sm font-extrabold text-gray-900 dark:text-white">
                                                {workshop.name}
                                            </span>
                                        </div>
                                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                                            {workshop.effect}
                                        </div>
                                        {showMatrices && <MatrixView workshopId={workshop.id} />}
                                        {!done && (
                                            <button
                                                type="button"
                                                onClick={() => handleRemove(gap)}
                                                className="mt-1 text-[11px] font-bold text-gray-400 transition-colors hover:text-cardinal"
                                            >
                                                {/* Снятие — тоже ход: счётчик растёт. «(−1 ход)» читалось как «вернёт ход». */}
                                                Снять · ещё один ход
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}

                    <div className="flex items-center rounded-xl bg-gray-100 dark:bg-gray-700 px-3 text-xs font-bold text-gray-500 dark:text-gray-300">
                        выход
                    </div>
                </div>

                {run.chain.length === 0 && selected === null && !done && (
                    <p className="mt-3 text-sm text-gray-400 dark:text-gray-500">
                        Конвейер пуст — сырьё проходит насквозь. Выберите цех на полке.
                    </p>
                )}
            </div>

            {/* — Полка цехов — */}
            {!done && (
                <div className="card-soft p-5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                            Полка цехов
                        </span>
                        <span className="text-xs font-bold text-gray-400 dark:text-gray-500">
                            свободных мест: {freeSlots(run)}
                        </span>
                    </div>

                    <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {shelf.map((id) => {
                            const workshop = workshopById(id);
                            const isSelected = selected === id;
                            const blocked = freeSlots(run) === 0;
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    disabled={blocked}
                                    onClick={() => setSelected(isSelected ? null : id)}
                                    className={`rounded-2xl border-2 p-3 text-left transition-all ${
                                        isSelected
                                            ? 'border-brand bg-brand/10'
                                            : blocked
                                                ? 'border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 opacity-60 cursor-default'
                                                : 'border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 hover:border-brand hover:bg-brand/5'
                                    }`}
                                >
                                    <div className="flex items-center gap-2">
                                        <span className="text-lg">{workshop.icon}</span>
                                        <span className="font-bold text-gray-900 dark:text-white">{workshop.name}</span>
                                        {isSelected && (
                                            <span className="ml-auto text-[11px] font-bold text-brand">выбран</span>
                                        )}
                                    </div>
                                    <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">{workshop.effect}</div>
                                    {showMatrices && <MatrixView workshopId={id} />}
                                </button>
                            );
                        })}
                        {shelf.length === 0 && (
                            <p className="text-sm text-gray-400 dark:text-gray-500">
                                Все цеха уже на конвейере. Если выход не тот — снимите какой-нибудь и переставьте.
                            </p>
                        )}
                    </div>

                    {selected !== null && (
                        <p className="mt-3 text-sm text-brand">
                            Выберите место на конвейере — под каждым показано, что получится на выходе.
                        </p>
                    )}
                </div>
            )}

            {/* — Итог — */}
            {done && (
                <div className="card-soft p-6">
                    <div className="text-3xl text-bee">{starRow(starsForRun(run))}</div>
                    <h3 className="mt-2 text-xl font-extrabold text-gray-900 dark:text-white">
                        {run.moves <= order.par ? 'Собрано с первого раза!' : 'Заказ сдан'}
                    </h3>
                    <p className="mt-1 text-gray-600 dark:text-gray-300">
                        {run.moves <= order.par
                            ? `Ровно ${order.par} ${order.par === 1 ? 'ход' : 'хода'} — ни одного лишнего.`
                            : `Ходов: ${run.moves}, минимум — ${order.par}. Порядок можно было угадать быстрее.`}
                        {' '}Награда: {order.spec.reward} монет.
                    </p>

                    {starsForRun(run) > bestAtStart.current && starsForRun(run) > 0 && (
                        <p className="mt-2 font-bold text-feather-shade dark:text-feather">Новый личный рекорд!</p>
                    )}

                    {/*
                      Порядок раскрывается только тому, кто собрал заказ без
                      лишних ходов, — ему это подтверждение, а не подсказка.
                      После сборки перебором показать ответ значило бы
                      обессмыслить «Ещё раз»: три звезды доставались бы
                      переписыванием готового, а не пониманием.
                    */}
                    <div className="mt-4 rounded-2xl bg-gray-50 dark:bg-gray-900/40 p-3">
                        {run.moves <= order.par ? (
                            <>
                                <div className="text-xs font-bold text-gray-500 dark:text-gray-400">
                                    ЕДИНСТВЕННЫЙ ВЕРНЫЙ ПОРЯДОК
                                </div>
                                <div className="mt-1 text-sm font-bold text-gray-700 dark:text-gray-200">
                                    {order.solution.map((id) => workshopById(id).name).join(' → ')}
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="text-xs font-bold text-gray-500 dark:text-gray-400">
                                    В ЦЕЛЬ ВЕДЁТ РОВНО ОДИН ПОРЯДОК
                                </div>
                                <div className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                                    Вы его нашли — лишних ходов: {run.moves - order.par}. Готовый ответ
                                    не показываем нарочно: «Ещё раз» стоит того, чтобы собрать
                                    конвейер сразу.
                                </div>
                            </>
                        )}
                    </div>

                    <div className="mt-5 flex flex-wrap gap-3">
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий заказ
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
                            На завод
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default BasisEmpireGame;
