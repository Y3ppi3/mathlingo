// src/components/games/IntegratorShieldGame.tsx
//
// UI «Щита интегратора». Игрок раскладывает плитки заряда по минутам волны;
// запас щита к каждой минуте — это сумма плиток слева минус уже поглощённый
// урон, то есть накопленная величина, посчитанная клеточками.
//
// Накопление показано живьём и меняется прямо под рукой: прятать его было бы
// враньём — игрок и так может сложить плитки глазами. «Пустить волну» ничего
// не открывает, а фиксирует результат и прокручивает минуты.
//
// Вся математика — в чистом src/games/integratorShield. Компонент не ходит в API.
import { useEffect, useRef, useState } from 'react';
import { useRulesDialog } from '../../hooks/useRulesDialog';
import { CHARGE_RULE, hitAt, type Wave } from '../../games/integratorShield/wave';
import {
    createRun, outcomeOf, reveal, starsForRun, survivedUntil, tilesUsed, toggleCell,
    type ShieldRun,
} from '../../games/integratorShield/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';

export interface ShieldRunResult {
    stars: 1 | 2 | 3;
    used: number;
    par: number;
    overflow: number;
    timeMs: number;
}

interface IntegratorShieldGameProps {
    level: Wave;
    bestStars?: number;
    hasNextLevel?: boolean;
    onPlace?: (minute: number, count: number) => void;
    onComplete?: (result: ShieldRunResult) => void;
    onExit?: (finished: boolean) => void;
    onNextLevel?: () => void;
    onRestart?: () => void;
}

// Вводный экран показываем один раз за сессию, а не на каждую волну.
let introSeenThisSession = false;

const starRow = (stars: number) => `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

const tileWord = (n: number) => {
    const tail = n % 10;
    if (n % 100 >= 11 && n % 100 <= 14) return 'плиток';
    if (tail === 1) return 'плитка';
    if (tail >= 2 && tail <= 4) return 'плитки';
    return 'плиток';
};

const IntegratorShieldGame = ({
    level, bestStars, hasNextLevel,
    onPlace, onComplete, onExit, onNextLevel, onRestart,
}: IntegratorShieldGameProps) => {
    const [run, setRun] = useState<ShieldRun>(() => createRun(level));
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const rulesRef = useRulesDialog(showIntro, () => dismissIntro(), { modal: false });
    const [playhead, setPlayhead] = useState<number | null>(null);

    const startRef = useRef<number>(Date.now());
    const reportedRef = useRef(false);
    const frameRef = useRef<number | null>(null);
    // Рекорд на момент входа: сохранение результата обновляет bestStars ещё до
    // отрисовки итога, и сравнение с живым значением всегда было бы ложным.
    const bestAtStart = useRef(bestStars ?? 0);

    useEffect(() => () => {
        if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    }, []);

    const revealed = run.status === 'revealed';
    const playing = playhead !== null;
    const outcome = outcomeOf(level, run);
    const used = tilesUsed(run);
    const stars = starsForRun(level, run);

    const handleCell = (minute: number, cellLevel: number) => {
        const next = toggleCell(level, run, minute, cellLevel);
        if (next === run) return;
        setRun(next);
        onPlace?.(minute, next.tiles[minute - 1]);
    };

    const handleLaunch = () => {
        const next = reveal(run);
        if (next === run) return;
        setRun(next);

        const reach = survivedUntil(level, next);
        const duration = Math.max(600, reach * 260);
        const startedAt = performance.now();
        const step = (now: number) => {
            const progress = Math.min(1, (now - startedAt) / duration);
            setPlayhead(progress * reach);
            if (progress < 1) frameRef.current = requestAnimationFrame(step);
            else {
                frameRef.current = null;
                setPlayhead(null);
            }
        };
        frameRef.current = requestAnimationFrame(step);

        if (reportedRef.current) return;
        const earned = starsForRun(level, next);
        if (earned === 0) return;
        reportedRef.current = true;
        onComplete?.({
            stars: earned,
            used: tilesUsed(next),
            par: level.par,
            overflow: outcomeOf(level, next).overflow,
            timeMs: Date.now() - startRef.current,
        });
    };

    const handleRestart = () => {
        if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
        setPlayhead(null);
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
                <div className="brand-icon-badge mb-4">🛡️</div>
                <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white">Щит интегратора</h2>
                <p className="mt-2 text-gray-600 dark:text-gray-300">
                    По базе бьют в известные заранее минуты и с известной силой. Щит
                    заряжается плитками энергии, которые вы раскладываете по минутам, — и
                    к каждому удару в накопителе должно быть не меньше, чем сила удара.
                </p>

                <div className="mt-5 rounded-2xl border-2 border-feather bg-feather/10 p-4">
                    <div className="text-xs font-bold uppercase tracking-wider text-feather-shade dark:text-feather">
                        Всё правило целиком
                    </div>
                    <p className="mt-1 font-bold text-gray-800 dark:text-gray-100">
                        Запас к минуте — это все плитки до неё включительно минус уже
                        поглощённый урон.
                    </p>
                    <p className="mt-1 text-sm font-bold text-gray-800 dark:text-gray-100">
                        ⚡ {CHARGE_RULE}
                    </p>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                        Площадь под графиком зарядки и есть накопленная энергия: важно не
                        когда именно вы заряжали, а сколько успело накопиться.
                    </p>
                </div>

                <ul className="mt-5 space-y-3 text-sm text-gray-700 dark:text-gray-300">
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">🔋</span>
                        <span>
                            <b>Накопитель не бездонный.</b> Всё, что зарядили сверх его
                            ёмкости, утекает — заранее залить всю волну не выйдет.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">↔️</span>
                        <span>
                            <b>Остаток переходит дальше.</b> Что не потратил один удар,
                            достаётся следующему, поэтому лишние плитки не нужны вовсе.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">⭐</span>
                        <span>
                            <b>Считается экономия.</b> Отбить волну мало — три звезды даёт
                            только самая скупая раскладка. Ничего не спрятано: считайте прямо
                            по клеткам.
                        </span>
                    </li>
                </ul>

                {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                <div className="mt-4">
                    <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                    <FirstMoveSteps gameId="integrator_shield" />
                </div>

                <TeachesNote gameId="integrator_shield" />

                <IntroActions>
                    <button
                        type="button"
                        onClick={dismissIntro}
                        className="btn-3d h-11 w-full bg-macaw hover:brightness-105 border-macaw-shade text-white focus-visible:ring-macaw-light"
                    >
                        Понятно, к щиту
                    </button>
                </IntroActions>
            </div>
        );
    }

    // Ширина колонки фиксированная, а не 1fr: иначе на короткой волне клетки
    // растягиваются в широкие полосы и перестают читаться как плитки.
    const columns = {
        gridTemplateColumns: `repeat(${level.minutes}, 2.75rem)`,
        justifyContent: 'center' as const,
    };
    const rows = Array.from({ length: level.perMinute }, (_, i) => level.perMinute - i);
    const minutes = Array.from({ length: level.minutes }, (_, i) => i + 1);
    const reached = (minute: number) => playhead === null || minute <= playhead;
    const breachAt = (minute: number) => outcome.breaches.find((b) => b.minute === minute);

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
            <FirstMoveHint gameId="integrator_shield" />
            {/* — Шапка — */}
            <div className="card-soft p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                            Тир {level.tier} · {level.minutes} мин · ударов {level.hits.length}
                        </div>
                        <h2 className="text-xl font-extrabold text-gray-900 dark:text-white">{level.title}</h2>
                        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{level.story}</p>
                    </div>
                    {bestAtStart.current > 0 && (
                        <span className="text-sm font-bold text-bee shrink-0" title="Ваш лучший результат">
                            рекорд {starRow(bestAtStart.current)}
                        </span>
                    )}
                </div>
            </div>

            {/* — Таймлайн — */}
            <div className="card-soft p-4 sm:p-5 overflow-x-auto">
                <div className="w-fit mx-auto">
                    {/* сетка плиток */}
                    {rows.map((cellLevel) => (
                        <div key={cellLevel} className="grid gap-1 mb-1" style={columns}>
                            {minutes.map((minute) => {
                                const filled = cellLevel <= run.tiles[minute - 1];
                                return (
                                    <button
                                        key={minute}
                                        type="button"
                                        disabled={revealed}
                                        aria-pressed={filled}
                                        aria-label={`Минута ${minute}: поставить ${cellLevel}`}
                                        onClick={() => handleCell(minute, cellLevel)}
                                        className={`h-11 rounded-lg border-2 transition-colors disabled:cursor-default ${
                                            filled
                                                ? 'border-macaw-shade bg-macaw'
                                                : 'border-gray-200 dark:border-gray-700 bg-transparent'
                                        } ${revealed ? '' : 'hover:border-macaw'} ${
                                            reached(minute) ? '' : 'opacity-30'
                                        }`}
                                    />
                                );
                            })}
                        </div>
                    ))}

                    {/* минуты */}
                    <div className="grid gap-1 border-t-2 border-gray-200 dark:border-gray-700 pt-1" style={columns}>
                        {minutes.map((minute) => (
                            <div key={minute} className="text-center text-[10px] font-bold text-gray-400 dark:text-gray-500 tabular-nums">
                                {minute}
                            </div>
                        ))}
                    </div>

                    {/* удары */}
                    <div className="grid gap-1 mt-1" style={columns}>
                        {minutes.map((minute) => {
                            const hit = hitAt(level, minute);
                            if (!hit) return <div key={minute} />;
                            const failed = revealed && breachAt(minute);
                            const covered = outcome.chargedAt[minute] >= hit.damage;
                            return (
                                <div
                                    key={minute}
                                    title={hit.label}
                                    className={`text-center text-[11px] font-extrabold tabular-nums rounded-md py-0.5 ${
                                        failed
                                            ? 'bg-cardinal text-white'
                                            : covered
                                                ? 'bg-feather/20 text-feather-shade dark:text-feather'
                                                : 'bg-cardinal/15 text-cardinal'
                                    }`}
                                >
                                    ⚡{hit.damage}
                                </div>
                            );
                        })}
                    </div>

                    {/* накопленный запас */}
                    <div className="grid gap-1 mt-1" style={columns}>
                        {minutes.map((minute) => {
                            const hit = hitAt(level, minute);
                            const dim = !reached(minute);
                            return (
                                <div
                                    key={minute}
                                    className={`text-center text-[11px] font-bold tabular-nums ${
                                        dim ? 'text-gray-300 dark:text-gray-600' : 'text-gray-600 dark:text-gray-300'
                                    }`}
                                >
                                    {hit
                                        ? `${outcome.chargedAt[minute]}→${outcome.storedAt[minute]}`
                                        : outcome.chargedAt[minute]}
                                </div>
                            );
                        })}
                    </div>
                    <div className="mt-1 text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                        запас в накопителе по минутам · под ударом: с зарядом минуты → после удара
                    </div>
                </div>
                {/* Та же фраза, что во вводной: порядок «заряд → урон» внутри минуты
                    иначе неочевиден — по сетке кажется, что успевают только плитки левее. */}
                <p data-testid="shield-charge-rule" className="mt-2 text-xs font-bold text-gray-600 dark:text-gray-300">
                    ⚡ {CHARGE_RULE}
                </p>

                {/* — Счётчики — */}
                <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t-2 border-gray-100 dark:border-gray-700 pt-3">
                    <div className="font-extrabold text-gray-900 dark:text-white tabular-nums">
                        Плиток: {used} из {level.budget}
                    </div>
                    <div className="text-xs font-bold text-gray-500 dark:text-gray-400 tabular-nums">
                        ёмкость накопителя {level.capacity}
                    </div>
                    {outcome.overflow > 0 && (
                        <div className="text-xs font-bold text-fox tabular-nums">
                            утекло сверх ёмкости: {outcome.overflow}
                        </div>
                    )}
                    {outcome.leak > 0 && (
                        <div className="text-xs font-bold text-cardinal tabular-nums">
                            пробой на {outcome.breaches[0].minute}-й минуте
                        </div>
                    )}
                </div>
            </div>

            {!revealed && (
                <button
                    type="button"
                    onClick={handleLaunch}
                    className="btn-3d h-11 w-full bg-macaw hover:brightness-105 border-macaw-shade text-white focus-visible:ring-macaw-light"
                >
                    Пустить волну ▶
                </button>
            )}

            {/* — Итог — */}
            {revealed && !playing && (
                <div className="card-soft p-6">
                    <div className={`text-3xl ${stars > 0 ? 'text-bee' : 'text-gray-300 dark:text-gray-600'}`}>
                        {starRow(stars)}
                    </div>
                    <h3 className="mt-2 text-xl font-extrabold text-gray-900 dark:text-white">
                        {outcome.leak > 0
                            ? `Пробой на ${outcome.breaches[0].minute}-й минуте`
                            : (stars === 3 ? 'Волна отбита впритык!' : 'Волна отбита')}
                    </h3>

                    <p className="mt-1 text-gray-600 dark:text-gray-300">
                        {outcome.leak > 0 ? (
                            <>
                                Потрачено {used} {tileWord(used)}, но не там, где нужно. Волна
                                проходится за {level.par} — ровно столько, сколько суммарного урона.
                            </>
                        ) : (
                            <>
                                Потрачено {used} {tileWord(used)} из {level.budget}.
                                {' '}Минимум — {level.par}: каждая плитка гасит ровно единицу урона,
                                а суммарный урон волны как раз {level.totalDamage}.
                            </>
                        )}
                    </p>

                    {outcome.leak > 0 && (
                        <div className="mt-4 rounded-2xl border-2 border-cardinal bg-cardinal/5 p-4">
                            <div className="text-xs font-bold uppercase tracking-wider text-cardinal">
                                Где запаса не хватило
                            </div>
                            <ul className="mt-2 space-y-1 text-sm text-gray-700 dark:text-gray-200">
                                {outcome.breaches.map((breach) => (
                                    <li key={breach.minute}>
                                        <b className="tabular-nums">{breach.minute}-я минута</b>, удар{' '}
                                        {breach.damage}: в накопителе было {breach.available},
                                        {' '}не хватило {breach.leak}.
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {outcome.leak === 0 && outcome.overflow > 0 && (
                        <div className="mt-4 rounded-2xl border-2 border-fox bg-fox/10 p-4 text-sm text-gray-700 dark:text-gray-200">
                            {outcome.overflow} {tileWord(outcome.overflow)} утекли сверх ёмкости
                            накопителя ({level.capacity}). Заряд, которому некуда деться, пропадает —
                            эти плитки пригодились бы позже.
                        </div>
                    )}

                    {stars > 0 && stars > bestAtStart.current && (
                        <p className="mt-2 font-bold text-feather-shade dark:text-feather">Новый личный рекорд!</p>
                    )}

                    <div className="mt-5 flex flex-wrap gap-3">
                        {hasNextLevel && outcome.leak === 0 && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d bg-macaw hover:brightness-105 border-macaw-shade text-white text-sm focus-visible:ring-macaw-light"
                            >
                                Следующая волна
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
                            Ко всем волнам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default IntegratorShieldGame;
