// src/components/games/RainBracketGame.tsx
//
// UI «Вилки дождя». Игрок видит замеры интенсивности в узлах сетки и строит две
// суммы Римана — нижнюю и верхнюю. Побеждает не тот, кто угадал число осадков, а
// тот, чья вилка узкая И при этом гарантированная.
//
// Гарантия не показывается по ходу расстановки: подсветить «здесь вы ошиблись»
// заранее — значит решить задачу за игрока. Зато показывается живая ширина
// вилки, и её видно, как она сжимается.
//
// Вся математика — в чистом src/games/rainBracket. Компонент не ходит в API.
import { useRef, useState } from 'react';
import { tightestHigh, tightestLow, type Season, type SegmentShape } from '../../games/rainBracket/season';
import {
    bracket, createRun, piecesOf, reveal, starsForRun, stepBound, toggleSplit,
    usedExtras, violations, type BracketRun,
} from '../../games/rainBracket/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote } from './GameGuideParts';

export interface BracketRunResult {
    stars: 1 | 2 | 3;
    width: number;
    par: number;
    extras: number;
    timeMs: number;
}

interface RainBracketGameProps {
    level: Season;
    bestStars?: number;
    hasNextLevel?: boolean;
    onBound?: (from: number, to: number, bound: 'low' | 'high', value: number) => void;
    onGauge?: (hour: number, placed: boolean) => void;
    onComplete?: (result: BracketRunResult) => void;
    onExit?: (finished: boolean) => void;
    onNextLevel?: () => void;
    onRestart?: () => void;
}

// Вводный экран показываем один раз за сессию, а не на каждый сезон.
let introSeenThisSession = false;

const starRow = (stars: number) => `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

/** Осадки бывают половинками миллиметра — целые печатаем без хвоста. */
const mm = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

const SHAPE_LABEL: Record<SegmentShape, string> = {
    up: 'только усиливается',
    down: 'только слабеет',
    peak: 'внутри шквал',
    dip: 'внутри затишье',
};

const SHAPE_GLYPH: Record<SegmentShape, string> = {
    up: '↗', down: '↘', peak: '⌒', dip: '⌣',
};

const SHAPE_TONE: Record<SegmentShape, string> = {
    up: 'text-macaw', down: 'text-macaw', peak: 'text-fox', dip: 'text-fox',
};

// — Геометрия графика —
const VIEW_W = 640;
const VIEW_H = 220;
const PAD_L = 34;
const PAD_R = 14;
const PAD_T = 12;
const PAD_B = 30;
const PLOT_W = VIEW_W - PAD_L - PAD_R;
const PLOT_H = VIEW_H - PAD_T - PAD_B;

const RainBracketGame = ({
    level, bestStars, hasNextLevel,
    onBound, onGauge, onComplete, onExit, onNextLevel, onRestart,
}: RainBracketGameProps) => {
    const [run, setRun] = useState<BracketRun>(() => createRun(level));
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);

    const startRef = useRef<number>(Date.now());
    const reportedRef = useRef(false);
    // Рекорд на момент входа: сохранение результата обновляет bestStars ещё до
    // отрисовки итога, и сравнение с живым значением всегда было бы ложным.
    const bestAtStart = useRef(bestStars ?? 0);

    const revealed = run.status === 'revealed';
    const view = bracket(level, run);
    const problems = revealed ? violations(level, run) : [];
    const guaranteed = problems.length === 0;
    const stars = starsForRun(level, run);

    const px = (hour: number) => PAD_L + (hour / level.hours) * PLOT_W;
    const py = (value: number) => PAD_T + PLOT_H - (value / level.ceiling) * PLOT_H;

    const handleStep = (index: number, half: number, bound: 'low' | 'high', delta: number) => {
        const next = stepBound(level, run, index, half, bound, delta);
        if (next === run) return;
        setRun(next);
        const piece = piecesOf(level, next, index)[half];
        const value = bound === 'low' ? next.picks[index].low[half] : next.picks[index].high[half];
        onBound?.(piece.from, piece.to, bound, value);
    };

    const handleGauge = (index: number) => {
        const next = toggleSplit(level, run, index);
        if (next === run) return;
        setRun(next);
        onGauge?.(level.segments[index].mid, next.picks[index].split);
    };

    const handleReveal = () => {
        const next = reveal(run);
        if (next === run) return;
        setRun(next);
        if (reportedRef.current) return;
        const earned = starsForRun(level, next);
        if (earned === 0) return;
        reportedRef.current = true;
        onComplete?.({
            stars: earned,
            width: bracket(level, next).width,
            par: level.par,
            extras: usedExtras(next),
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
            <div className="card-soft p-6 sm:p-8">
                <div className="brand-icon-badge mb-4">🌧️</div>
                <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white">Вилка дождя</h2>
                <p className="mt-2 text-gray-600 dark:text-gray-300">
                    Сколько миллиметров выпадет за сезон, точно не знает никто: дождемеры
                    сняли показания всего несколько раз. Зато можно назвать две суммы —
                    заведомо меньшую и заведомо большую, — между которыми истина лежит
                    наверняка. Чем ближе они друг к другу, тем лучше прогноз.
                </p>

                <div className="mt-5 rounded-2xl border-2 border-feather bg-feather/10 p-4">
                    <div className="text-xs font-bold uppercase tracking-wider text-feather-shade dark:text-feather">
                        Всё правило целиком
                    </div>
                    <p className="mt-1 font-bold text-gray-800 dark:text-gray-100">
                        Крайние замеры участка ограничивают дождь только там, где он всё
                        время усиливается или всё время слабеет.
                    </p>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                        Если внутри участка спрятан шквал, сверху гарантирует только шкала
                        дождемера. Если спрятано затишье — снизу гарантирует только ноль.
                    </p>
                </div>

                <ul className="mt-5 space-y-3 text-sm text-gray-700 dark:text-gray-300">
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">📏</span>
                        <span>
                            <b>Вклад участка — это прямоугольник.</b> Интенсивность в мм/ч,
                            умноженная на его длительность в часах. Сложите все нижние
                            прямоугольники — получите нижнюю оценку, все верхние — верхнюю.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">⌖</span>
                        <span>
                            <b>Свободный дождемер режет участок пополам.</b> На ровном участке
                            это сужает вилку ровно вдвое: чем мельче участки, тем ближе обе
                            оценки к истине.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">⭐</span>
                        <span>
                            <b>Узкая — не значит верная.</b> Вилка, которая накрыла истину
                            случайно, звёзд не приносит: засчитывается только та, что
                            гарантирована формой дождя.
                        </span>
                    </li>
                </ul>

                {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                <div className="mt-4">
                    <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                    <FirstMoveSteps gameId="rain_bracket" />
                </div>

                <TeachesNote gameId="rain_bracket" />

                <button
                    type="button"
                    onClick={dismissIntro}
                    className="btn-3d mt-6 w-full bg-macaw hover:brightness-105 border-macaw-shade text-white focus-visible:ring-macaw-light"
                >
                    Понятно, к прогнозу
                </button>
            </div>
        );
    }

    const brokenPieces = new Set(problems.map((p) => `${p.from}-${p.to}`));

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
                    className="w-8 h-8 rounded-full border border-gray-200 dark:border-gray-700 text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-brand hover:border-brand transition-colors"
                >
                    ?
                </button>
            </div>
            <FirstMoveHint gameId="rain_bracket" />
            {/* — Шапка — */}
            <div className="card-soft p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                            Тир {level.tier} · {level.hours} ч · участков {level.segments.length}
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

            {/* — График — */}
            <div className="card-soft p-4 sm:p-5">
                <svg
                    viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                    className="w-full"
                    role="img"
                    aria-label={`Замеры интенсивности: ${level.segments
                        .map((s) => `${s.from} ч — ${level.intensity[s.from]}`)
                        .join(', ')}, ${level.hours} ч — ${level.intensity[level.hours]} мм/ч`}
                >
                    {/* шкала дождемера */}
                    <line
                        x1={PAD_L} y1={py(level.ceiling)} x2={VIEW_W - PAD_R} y2={py(level.ceiling)}
                        className="stroke-gray-300 dark:stroke-gray-600" strokeWidth={1.5} strokeDasharray="5 4"
                    />
                    <text x={2} y={py(level.ceiling) + 4} className="fill-gray-400 text-[10px] font-bold">
                        {level.ceiling}
                    </text>
                    <text x={2} y={py(0) + 4} className="fill-gray-400 text-[10px] font-bold">0</text>

                    {/* вилка игрока: по прямоугольнику на каждый кусок */}
                    {level.segments.map((_, index) =>
                        piecesOf(level, run, index).map((piece, half) => {
                            const low = run.picks[index].low[half];
                            const high = run.picks[index].high[half];
                            const broken = revealed && brokenPieces.has(`${piece.from}-${piece.to}`);
                            return (
                                <rect
                                    key={`${piece.from}-${piece.to}`}
                                    x={px(piece.from)} y={py(high)}
                                    width={px(piece.to) - px(piece.from)}
                                    height={Math.max(0, py(low) - py(high))}
                                    className={broken
                                        ? 'fill-cardinal/20 stroke-cardinal'
                                        : 'fill-macaw/20 stroke-macaw'}
                                    strokeWidth={1.5}
                                />
                            );
                        }),
                    )}

                    {/* Граница, которую дождь пробил. Отдельной линией, потому что
                        при совпавших границах прямоугольник вырождается в ничто и
                        нарушение на графике было бы не видно вовсе. */}
                    {problems.map((problem) => (
                        <line
                            key={`broken-${problem.from}-${problem.to}-${problem.kind}`}
                            x1={px(problem.from)} y1={py(problem.chosen)}
                            x2={px(problem.to)} y2={py(problem.chosen)}
                            className="stroke-cardinal" strokeWidth={3} strokeDasharray="6 4"
                        />
                    ))}

                    {/* ось времени */}
                    <line
                        x1={PAD_L} y1={py(0)} x2={VIEW_W - PAD_R} y2={py(0)}
                        className="stroke-gray-300 dark:stroke-gray-600" strokeWidth={1.5}
                    />

                    {/* настоящая интенсивность — только после прокрутки */}
                    {revealed && (
                        <polyline
                            points={level.intensity.map((value, hour) => `${px(hour)},${py(value)}`).join(' ')}
                            className="fill-none stroke-feather" strokeWidth={3} strokeLinejoin="round"
                        />
                    )}

                    {/* известные замеры */}
                    {level.segments.map((segment, index) => (
                        <g key={`dots-${segment.index}`}>
                            <circle
                                cx={px(segment.from)} cy={py(level.intensity[segment.from])} r={4}
                                className="fill-gray-700 dark:fill-gray-200"
                            />
                            {run.picks[index].split && (
                                <circle
                                    cx={px(segment.mid)} cy={py(level.intensity[segment.mid])} r={4}
                                    className="fill-brand stroke-white dark:stroke-gray-800" strokeWidth={1.5}
                                />
                            )}
                        </g>
                    ))}
                    <circle
                        cx={px(level.hours)} cy={py(level.intensity[level.hours])} r={4}
                        className="fill-gray-700 dark:fill-gray-200"
                    />

                    {/* подписи часов и форма каждого участка */}
                    {level.segments.map((segment) => (
                        <g key={`axis-${segment.index}`}>
                            <text
                                x={px(segment.from)} y={VIEW_H - 14} textAnchor="middle"
                                className="fill-gray-400 text-[10px] font-bold"
                            >
                                {segment.from}
                            </text>
                            <text
                                x={(px(segment.from) + px(segment.to)) / 2} y={VIEW_H - 2} textAnchor="middle"
                                className={`${SHAPE_TONE[segment.shape]} text-[12px] font-bold`}
                            >
                                {SHAPE_GLYPH[segment.shape]}
                            </text>
                        </g>
                    ))}
                    <text
                        x={px(level.hours)} y={VIEW_H - 14} textAnchor="middle"
                        className="fill-gray-400 text-[10px] font-bold"
                    >
                        {level.hours}
                    </text>
                </svg>

                {/* — Живая вилка — */}
                <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t-2 border-gray-100 dark:border-gray-700 pt-3">
                    <div className="font-extrabold text-gray-900 dark:text-white tabular-nums">
                        Вилка: {mm(view.low)} … {mm(view.high)} мм
                    </div>
                    <div className="text-sm font-bold text-macaw tabular-nums">
                        ширина {mm(view.width)} мм
                    </div>
                    {level.extras > 0 && (
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">
                            дождемеров свободно: {level.extras - usedExtras(run)} из {level.extras}
                        </div>
                    )}
                </div>
            </div>

            {/* — Участки — */}
            {level.segments.map((segment, index) => {
                const pieces = piecesOf(level, run, index);
                const split = run.picks[index].split;

                return (
                    <div key={segment.index} className="card-soft p-4 sm:p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <span className="font-extrabold text-gray-900 dark:text-white tabular-nums">
                                    {segment.from}–{segment.to} ч
                                </span>
                                <span className={`text-sm font-bold ${SHAPE_TONE[segment.shape]}`}>
                                    {SHAPE_GLYPH[segment.shape]} {SHAPE_LABEL[segment.shape]}
                                </span>
                            </div>
                            {level.extras > 0 && (
                                <button
                                    type="button"
                                    disabled={revealed || (!split && usedExtras(run) >= level.extras)}
                                    aria-label={`${split ? 'Убрать' : 'Поставить'} дождемер на ${segment.mid}-м часу`}
                                    onClick={() => handleGauge(index)}
                                    className={`rounded-xl border-2 px-3 py-1.5 text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-default ${
                                        split
                                            ? 'border-brand bg-brand text-white'
                                            : 'border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:border-brand'
                                    }`}
                                >
                                    ⌖ Дождемер на {segment.mid} ч
                                </button>
                            )}
                        </div>

                        <div className={`mt-3 ${split ? 'space-y-3' : ''}`}>
                            {pieces.map((piece, half) => {
                                const low = run.picks[index].low[half];
                                const high = run.picks[index].high[half];
                                const span = piece.to - piece.from;
                                const broken = revealed && brokenPieces.has(`${piece.from}-${piece.to}`);

                                const Stepper = ({ bound }: { bound: 'low' | 'high' }) => {
                                    const value = bound === 'low' ? low : high;
                                    return (
                                        <div className="flex items-center gap-1">
                                            <span className="text-xs font-bold text-gray-500 dark:text-gray-400 w-14">
                                                {bound === 'low' ? 'снизу' : 'сверху'}
                                            </span>
                                            <button
                                                type="button"
                                                disabled={revealed}
                                                aria-label={`${piece.from}–${piece.to} ч: ${bound === 'low' ? 'нижняя' : 'верхняя'} граница ниже`}
                                                onClick={() => handleStep(index, half, bound, -1)}
                                                className="h-8 w-8 rounded-lg border-2 border-gray-200 dark:border-gray-600 font-extrabold text-gray-600 dark:text-gray-300 hover:border-macaw disabled:opacity-40 disabled:cursor-default"
                                            >
                                                ‹
                                            </button>
                                            <span className="w-12 text-center font-extrabold tabular-nums text-gray-900 dark:text-white">
                                                {value}
                                            </span>
                                            <button
                                                type="button"
                                                disabled={revealed}
                                                aria-label={`${piece.from}–${piece.to} ч: ${bound === 'low' ? 'нижняя' : 'верхняя'} граница выше`}
                                                onClick={() => handleStep(index, half, bound, 1)}
                                                className="h-8 w-8 rounded-lg border-2 border-gray-200 dark:border-gray-600 font-extrabold text-gray-600 dark:text-gray-300 hover:border-macaw disabled:opacity-40 disabled:cursor-default"
                                            >
                                                ›
                                            </button>
                                        </div>
                                    );
                                };

                                return (
                                    <div
                                        key={`${piece.from}-${piece.to}`}
                                        role="group"
                                        aria-label={`Кусок ${piece.from}–${piece.to} ч`}
                                        className={`rounded-2xl border-2 p-3 ${
                                            broken
                                                ? 'border-cardinal bg-cardinal/5'
                                                : 'border-gray-100 dark:border-gray-700'
                                        }`}
                                    >
                                        <div className="text-[11px] font-bold text-gray-400 dark:text-gray-500 tabular-nums">
                                            {piece.from}–{piece.to} ч · замеры {level.intensity[piece.from]} и{' '}
                                            {level.intensity[piece.to]} мм/ч
                                        </div>
                                        <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
                                            <Stepper bound="low" />
                                            <Stepper bound="high" />
                                            <span className="text-xs font-bold text-gray-500 dark:text-gray-400 tabular-nums">
                                                вклад {mm(low * span)}…{mm(high * span)} мм
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            })}

            {!revealed && (
                <button
                    type="button"
                    onClick={handleReveal}
                    className="btn-3d w-full bg-macaw hover:brightness-105 border-macaw-shade text-white focus-visible:ring-macaw-light"
                >
                    Пустить дождь ▶
                </button>
            )}

            {/* — Итог — */}
            {revealed && (
                <div className="card-soft p-6">
                    <div className={`text-3xl ${stars > 0 ? 'text-bee' : 'text-gray-300 dark:text-gray-600'}`}>
                        {starRow(stars)}
                    </div>
                    <h3 className="mt-2 text-xl font-extrabold text-gray-900 dark:text-white">
                        {guaranteed
                            ? (stars === 3 ? 'Самая узкая вилка!' : 'Вилка гарантирована')
                            : 'Вилка ничего не гарантирует'}
                    </h3>

                    {/* При нарушенной гарантии ширину не сравниваем: узкая нечестная
                        вилка бывает уже честной, и сравнение читалось бы как похвала. */}
                    <p className="mt-1 text-gray-600 dark:text-gray-300">
                        {guaranteed ? (
                            <>
                                Выпало {mm(level.truth)} мм. Ваша вилка — {mm(view.low)}…{mm(view.high)} мм,
                                ширина {mm(view.width)}. Самая узкая возможная —{' '}
                                {mm(level.parLow)}…{mm(level.parHigh)}, ширина {mm(level.par)}.
                            </>
                        ) : (
                            <>
                                Выпало {mm(level.truth)} мм. Ваша вилка — {mm(view.low)}…{mm(view.high)} мм,
                                но держится она не на форме дождя, а на удаче. Гарантированная вилка
                                на этом сезоне — {mm(level.parLow)}…{mm(level.parHigh)} мм.
                            </>
                        )}
                    </p>

                    {!guaranteed && (
                        <div className="mt-4 rounded-2xl border-2 border-cardinal bg-cardinal/5 p-4">
                            <div className="text-xs font-bold uppercase tracking-wider text-cardinal">
                                Где граница не удержала дождь
                            </div>
                            <ul className="mt-2 space-y-1 text-sm text-gray-700 dark:text-gray-200">
                                {problems.map((problem) => (
                                    <li key={`${problem.from}-${problem.to}-${problem.kind}`}>
                                        <b className="tabular-nums">{problem.from}–{problem.to} ч</b>:{' '}
                                        {problem.kind === 'high'
                                            ? `сверху вы взяли ${problem.chosen} мм/ч, а дождь доходил до ${problem.actual}.`
                                            : `снизу вы взяли ${problem.chosen} мм/ч, а дождь опускался до ${problem.actual}.`}
                                    </li>
                                ))}
                            </ul>
                            <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                                Такая вилка может накрыть истину, а может и нет — обещать она ничего
                                не может, поэтому звёзд не приносит.
                            </p>
                        </div>
                    )}

                    {guaranteed && stars < 3 && (
                        <div className="mt-4 rounded-2xl border-2 border-macaw bg-macaw/10 p-4 text-sm text-gray-700 dark:text-gray-200">
                            Всё честно, но запас остался. Тесные границы для каждого куска:{' '}
                            {level.segments.flatMap((_, index) =>
                                piecesOf(level, run, index).map((piece) =>
                                    `${piece.from}–${piece.to} ч → ${tightestLow(piece)}…${tightestHigh(piece)}`),
                            ).join('; ')}.
                        </div>
                    )}

                    {stars > 0 && stars > bestAtStart.current && (
                        <p className="mt-2 font-bold text-feather-shade dark:text-feather">Новый личный рекорд!</p>
                    )}

                    <div className="mt-5 flex flex-wrap gap-3">
                        {hasNextLevel && guaranteed && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d bg-macaw hover:brightness-105 border-macaw-shade text-white text-sm focus-visible:ring-macaw-light"
                            >
                                Следующий сезон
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
                            Ко всем сезонам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default RainBracketGame;
