// src/components/games/GrowthGardenGame.tsx
//
// UI «Сада скоростей роста». Игрок видит первые дни роста и ставит удобрение
// на тот будущий день, когда растение будет расти быстрее всего. Потом одна
// прокрутка показывает всю кривую сразу.
//
// Почему ставка заранее, а не «удобрить сейчас» в реальном времени: иначе
// перегиб половины растений случался бы, пока игрока нет, и игра наказывала
// бы за то, что человек живёт своей жизнью. Здесь пропустить нечего.
//
// Вся математика — в чистом src/games/growthGarden. Компонент не ходит в API.
import { useRef, useState } from 'react';
import { useRulesDialog } from '../../hooks/useRulesDialog';
import { halfLimit, type Plant } from '../../games/growthGarden/logistic';
import type { GardenLevel } from '../../games/growthGarden/levels';
import {
    allBetsPlaced, createRun, deviationFor, placeBet, reveal, starsForRun, totalDeviation,
    type GardenRun,
} from '../../games/growthGarden/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';

export interface GardenRunResult {
    stars: 1 | 2 | 3;
    deviation: number;
    plants: number;
    timeMs: number;
}

interface GrowthGardenGameProps {
    level: GardenLevel;
    bestStars?: number;
    hasNextLevel?: boolean;
    onBet?: (plantId: string, day: number) => void;
    onComplete?: (result: GardenRunResult) => void;
    onExit?: (finished: boolean) => void;
    onNextLevel?: () => void;
    onRestart?: () => void;
}

// Вводный экран показываем один раз за сессию, а не на каждую грядку.
let introSeenThisSession = false;

const starRow = (stars: number) => `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

const dayWord = (n: number) => {
    const tail = n % 10;
    if (n % 100 >= 11 && n % 100 <= 14) return 'дней';
    if (tail === 1) return 'день';
    if (tail >= 2 && tail <= 4) return 'дня';
    return 'дней';
};

// — Геометрия графика роста —
const VIEW_W = 560;
const VIEW_H = 150;
const PAD_L = 30;
const PAD_R = 12;
const PAD_T = 10;
const PAD_B = 20;
const PLOT_W = VIEW_W - PAD_L - PAD_R;
const PLOT_H = VIEW_H - PAD_T - PAD_B;

const GrowthGardenGame = ({
    level, bestStars, hasNextLevel,
    onBet, onComplete, onExit, onNextLevel, onRestart,
}: GrowthGardenGameProps) => {
    const [run, setRun] = useState<GardenRun>(() => createRun(level));
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const rulesRef = useRulesDialog(showIntro, () => dismissIntro(), { modal: false });

    const startRef = useRef<number>(Date.now());
    const reportedRef = useRef(false);
    // Рекорд на момент входа: сохранение результата обновляет bestStars ещё до
    // отрисовки итога, и сравнение с живым значением всегда было бы ложным.
    const bestAtStart = useRef(bestStars ?? 0);

    const revealed = run.status === 'revealed';

    const handleBet = (index: number, day: number) => {
        const next = placeBet(level, run, index, day);
        if (next === run) return;
        setRun(next);
        onBet?.(level.plants[index].id, day);
    };

    const handleReveal = () => {
        const next = reveal(run);
        if (next === run) return;
        setRun(next);
        if (reportedRef.current) return;
        const stars = starsForRun(level, next);
        if (stars === 0) return;
        reportedRef.current = true;
        onComplete?.({
            stars,
            deviation: totalDeviation(level, next),
            plants: level.plants.length,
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
                <div className="brand-icon-badge mb-4">🌱</div>
                <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white">Сад скоростей роста</h2>
                <p className="mt-2 text-gray-600 dark:text-gray-300">
                    Растение сначала едва заметно, потом рвётся вверх, потом упирается в свой
                    потолок. Удобрение даёт полный эффект ровно в тот день, когда рост самый
                    быстрый. Вы ставите его заранее — и смотрите, что вышло.
                </p>

                <div className="mt-5 rounded-2xl border-2 border-feather bg-feather/10 p-4">
                    <div className="text-xs font-bold uppercase tracking-wider text-feather-shade dark:text-feather">
                        Всё правило целиком
                    </div>
                    <p className="mt-1 font-bold text-gray-800 dark:text-gray-100">
                        Быстрее всего растение растёт в тот день, когда проходит половину
                        своей предельной высоты.
                    </p>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                        До половины оно разгоняется, после — тормозит. Предел написан на
                        пакетике, так что искать нужно только день.
                    </p>
                </div>

                <ul className="mt-5 space-y-3 text-sm text-gray-700 dark:text-gray-300">
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">📈</span>
                        <span>
                            <b>Смотрите на множитель.</b> Пока растение разгоняется, за день оно
                            прибавляет примерно во столько же раз. Отсюда и считается, когда оно
                            дойдёт до половины.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">🕰️</span>
                        <span>
                            <b>Иногда пик уже позади.</b> Если прирост из дня в день уже падает,
                            половина пройдена — ставить в будущее поздно.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">⭐</span>
                        <span>
                            <b>Провала нет.</b> Промах — это «мимо на день», а не проигрыш: игра
                            покажет всю кривую и объяснит, где был пик.
                        </span>
                    </li>
                </ul>

                {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                <div className="mt-4">
                    <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                    <FirstMoveSteps gameId="growth_garden" />
                </div>

                <TeachesNote gameId="growth_garden" />

                <IntroActions>
                    <button
                        type="button"
                        onClick={dismissIntro}
                        className="btn-3d w-full bg-feather hover:brightness-105 border-feather-shade text-white focus-visible:ring-feather-light"
                    >
                        Понятно, к грядке
                    </button>
                </IntroActions>
            </div>
        );
    }

    const PlantChart = ({ plant, bet }: { plant: Plant; bet: number | null }) => {
        const half = halfLimit(plant);
        const top = plant.limit;
        const px = (day: number) => PAD_L + (day / level.totalDays) * PLOT_W;
        const py = (height: number) => PAD_T + PLOT_H - (height / top) * PLOT_H;

        const upto = revealed ? level.totalDays : level.window;
        const line = plant.heights
            .slice(0, upto + 1)
            .map((height, day) => `${px(day)},${py(height)}`)
            .join(' ');

        return (
            <svg
                viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                className="w-full"
                role="img"
                aria-label={`Рост: ${plant.heights.slice(1, upto + 1).join(', ')} см`}
            >
                {/* то, что ещё не показано */}
                {!revealed && (
                    <>
                        <rect
                            x={px(level.window)} y={PAD_T}
                            width={px(level.totalDays) - px(level.window)} height={PLOT_H}
                            className="fill-gray-100 dark:fill-gray-800"
                        />
                        <text
                            x={(px(level.window) + px(level.totalDays)) / 2}
                            y={PAD_T + PLOT_H / 2}
                            textAnchor="middle"
                            className="fill-gray-300 dark:fill-gray-600 text-[22px] font-extrabold"
                        >
                            ?
                        </text>
                    </>
                )}

                {/* половина предела — та самая высота, где рост максимален */}
                <line
                    x1={PAD_L} y1={py(half)} x2={VIEW_W - PAD_R} y2={py(half)}
                    className="stroke-macaw" strokeWidth={1.5} strokeDasharray="5 4"
                />
                <text x={2} y={py(half) + 4} className="fill-macaw text-[10px] font-bold">{half}</text>
                <text x={2} y={py(0) + 4} className="fill-gray-400 text-[10px] font-bold">0</text>

                {/* ось дней */}
                <line
                    x1={PAD_L} y1={py(0)} x2={VIEW_W - PAD_R} y2={py(0)}
                    className="stroke-gray-300 dark:stroke-gray-600" strokeWidth={1.5}
                />
                {Array.from({ length: level.totalDays }, (_, i) => i + 1)
                    .filter((day) => day % 2 === 1)
                    .map((day) => (
                        <text
                            key={day} x={px(day)} y={VIEW_H - 6}
                            textAnchor="middle"
                            className="fill-gray-400 text-[9px] font-bold"
                        >
                            {day}
                        </text>
                    ))}

                <polyline points={line} className="fill-none stroke-feather" strokeWidth={3} strokeLinejoin="round" />

                {/* Ставка игрока. После прокрутки, если она совпала с пиком, не
                    рисуем её вовсе: иначе две линии легли бы одна на другую. */}
                {bet !== null && !(revealed && bet === plant.bestDay) && (
                    <line
                        x1={px(bet)} y1={PAD_T} x2={px(bet)} y2={py(0)}
                        className={revealed && bet !== plant.bestDay ? 'stroke-fox' : 'stroke-brand'}
                        strokeWidth={2.5}
                    />
                )}

                {/* настоящий пик — только после прокрутки */}
                {revealed && (
                    <>
                        <line
                            x1={px(plant.bestDay)} y1={PAD_T} x2={px(plant.bestDay)} y2={py(0)}
                            className="stroke-feather-shade" strokeWidth={2.5} strokeDasharray="4 3"
                        />
                        <circle
                            cx={px(plant.bestDay)} cy={py(plant.heights[plant.bestDay])} r={5}
                            className="fill-feather stroke-white dark:stroke-gray-800" strokeWidth={2}
                        />
                    </>
                )}
            </svg>
        );
    };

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
            <FirstMoveHint gameId="growth_garden" />
            {/* — Шапка — */}
            <div className="card-soft p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                            Тир {level.tier} · видно {level.window} {dayWord(level.window)} из {level.totalDays}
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

            {/* — Растения — */}
            {level.plants.map((plant, index) => {
                const bet = run.bets[index];
                const deviation = deviationFor(level, run, index);
                const half = halfLimit(plant);

                return (
                    <div key={plant.id} className="card-soft p-5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <span className="text-xl">{plant.emoji}</span>
                                <span className="font-extrabold text-gray-900 dark:text-white">{plant.name}</span>
                                <span className="text-xs font-bold text-gray-400 dark:text-gray-500">
                                    вырастает до {plant.limit} см
                                </span>
                            </div>
                            {level.showHalfHint && (
                                <span className="text-xs font-bold text-macaw">половина — {half} см</span>
                            )}
                        </div>

                        <div className="mt-3">
                            <PlantChart plant={plant} bet={bet} />
                        </div>

                        {/* Таблица наблюдений */}
                        <div className="mt-2 overflow-x-auto">
                            <table className="w-full min-w-[24rem] text-center tabular-nums">
                                <tbody>
                                    <tr className="text-[11px] font-bold text-gray-400 dark:text-gray-500">
                                        <td className="text-left pr-2 whitespace-nowrap">день</td>
                                        {Array.from({ length: level.window }, (_, i) => (
                                            <td key={i}>{i + 1}</td>
                                        ))}
                                    </tr>
                                    <tr className="text-sm font-bold text-gray-800 dark:text-gray-100">
                                        <td className="text-left pr-2 whitespace-nowrap text-[11px] text-gray-400 dark:text-gray-500">
                                            высота
                                        </td>
                                        {Array.from({ length: level.window }, (_, i) => (
                                            <td key={i}>{plant.heights[i + 1]}</td>
                                        ))}
                                    </tr>
                                    {level.showIncrements && (
                                        <tr className="text-[11px] font-bold text-feather-shade dark:text-feather">
                                            <td className="text-left pr-2 whitespace-nowrap text-gray-400 dark:text-gray-500">
                                                прирост
                                            </td>
                                            {Array.from({ length: level.window }, (_, i) => (
                                                <td key={i}>+{plant.increments[i + 1]}</td>
                                            ))}
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {/* Ставка */}
                        <div className="mt-4 border-t-2 border-gray-100 dark:border-gray-700 pt-3">
                            <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400">
                                {revealed
                                    ? 'Зелёным — настоящий пик роста'
                                    : 'В какой день удобрять?'}
                            </div>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {Array.from({ length: level.totalDays }, (_, i) => i + 1).map((day) => {
                                    const chosen = bet === day;
                                    const correct = revealed && day === plant.bestDay;
                                    return (
                                        <button
                                            key={day}
                                            type="button"
                                            aria-label={`${plant.name}: удобрить на ${day}-й день`}
                                            disabled={revealed}
                                            onClick={() => handleBet(index, day)}
                                            className={`h-11 w-11 rounded-xl border-2 text-sm font-extrabold tabular-nums transition-colors ${
                                                correct
                                                    ? 'border-feather-shade bg-feather text-white'
                                                    : chosen
                                                        ? revealed
                                                            ? 'border-fox bg-fox/20 text-fox'
                                                            : 'border-brand bg-brand text-white'
                                                        : 'border-gray-200 dark:border-gray-600 text-gray-500 dark:text-gray-400'
                                            } ${revealed ? '' : 'hover:border-brand'} disabled:cursor-default`}
                                        >
                                            {day}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Разбор */}
                        {revealed && (
                            <div className={`mt-3 rounded-2xl border-2 p-3 ${
                                deviation === 0
                                    ? 'border-feather bg-feather/10'
                                    : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800'
                            }`}>
                                <div className={`text-xs font-bold uppercase tracking-wider ${
                                    deviation === 0 ? 'text-feather-shade dark:text-feather' : 'text-gray-500 dark:text-gray-400'
                                }`}>
                                    {deviation === 0 ? 'Точно в день' : `Мимо на ${deviation} ${dayWord(deviation ?? 0)}`}
                                </div>
                                {/* Формулировка безличная: «пальма рос» и «тыква рос»
                                    получались бы при подстановке имени в глагол. */}
                                <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
                                    <b>{plant.name}</b>: пик роста — {plant.bestDay}-й день,
                                    {' '}+{plant.increments[plant.bestDay]} см за сутки. Именно тогда высота
                                    перешагнула половину предела ({half} см из {plant.limit}):
                                    {' '}было {plant.heights[plant.bestDay - 1]},
                                    {' '}стало {plant.heights[plant.bestDay]}.
                                </p>
                            </div>
                        )}
                    </div>
                );
            })}

            {!revealed && (
                <button
                    type="button"
                    disabled={!allBetsPlaced(run)}
                    onClick={handleReveal}
                    className="btn-3d h-11 w-full bg-feather hover:brightness-105 border-feather-shade text-white disabled:opacity-50 focus-visible:ring-feather-light"
                >
                    {allBetsPlaced(run) ? 'Закопать и ждать ▶' : 'Поставьте удобрение каждому растению'}
                </button>
            )}

            {/* — Итог — */}
            {revealed && (
                <div className="card-soft p-6">
                    <div className="text-3xl text-bee">{starRow(starsForRun(level, run))}</div>
                    <h3 className="mt-2 text-xl font-extrabold text-gray-900 dark:text-white">
                        {totalDeviation(level, run) === 0 ? 'Всё точно в день!' : 'Урожай собран'}
                    </h3>
                    <p className="mt-1 text-gray-600 dark:text-gray-300">
                        {totalDeviation(level, run) === 0
                            ? 'Каждое удобрение легло ровно в пик роста.'
                            : `Суммарный промах — ${totalDeviation(level, run)} ${dayWord(totalDeviation(level, run))}. `
                              + 'Пик всегда там, где растение проходит половину своего предела.'}
                    </p>

                    {starsForRun(level, run) > bestAtStart.current && (
                        <p className="mt-2 font-bold text-feather-shade dark:text-feather">Новый личный рекорд!</p>
                    )}

                    <div className="mt-5 flex flex-wrap gap-3">
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующая грядка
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
                            К грядкам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default GrowthGardenGame;
