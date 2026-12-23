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
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRulesDialog } from '../../hooks/useRulesDialog';
import { tightestHigh, tightestLow, type Season, type SegmentShape } from '../../games/rainBracket/season';
import {
    bracket, createRun, piecesOf, reveal, starsForRun, stepBound, toggleSplit,
    usedExtras, violations, type BracketRun,
} from '../../games/rainBracket/engine';
import { FirstMoveHint, FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';
import { rainBracketSession } from '../../games/rainBracket/session';

/** Подсказка на месте — только на первом сезоне и только на первом участке. */
const COACH_LEVEL_ID = 'rb-1';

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
const PAD_R = 14;
const PAD_T = 12;
const PLOT_H = 178;
// График тянется по ширине карточки: на телефоне 640 единиц — это ~310 px,
// и подписи в 10 единиц становились 5-пиксельными. Шрифт и поля под подписи
// растут обратно пропорционально масштабу — на экране подписи не мельче
// заданного размера в px.
const BASE_PAD_L = 34;
const BASE_PAD_B = 30;

const RainBracketGame = ({
    level, bestStars, hasNextLevel,
    onBound, onGauge, onComplete, onExit, onNextLevel, onRestart,
}: RainBracketGameProps) => {
    const [run, setRun] = useState<BracketRun>(() => createRun(level));
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const rulesRef = useRulesDialog(showIntro, () => dismissIntro(), { modal: false });
    const coachLevel = level.level_id === COACH_LEVEL_ID && level.segments[0]?.shape === 'up';
    const [coachOn, setCoachOn] = useState(coachLevel && !rainBracketSession.coachDone);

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

    // График появляется не сразу (сначала правила), поэтому — callback-ref:
    // замер и наблюдение за шириной начинаются, когда <svg> действительно в DOM.
    const [textScale, setTextScale] = useState(1);
    const chartObserver = useRef<ResizeObserver | null>(null);
    const svgRef = useCallback((svg: SVGSVGElement | null) => {
        chartObserver.current?.disconnect();
        chartObserver.current = null;
        if (!svg) return;
        const measure = () => {
            const w = svg.getBoundingClientRect().width;
            if (w > 0) setTextScale(Math.max(1, VIEW_W / w));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        chartObserver.current = new ResizeObserver(measure);
        chartObserver.current.observe(svg);
    }, []);
    /** Размер в единицах графика, который на экране будет `px` пикселей (не меньше). */
    const fs = (screenPx: number) => screenPx * textScale;
    const PAD_L = BASE_PAD_L * textScale;
    const PAD_B = BASE_PAD_B * textScale;
    const PLOT_W = VIEW_W - PAD_L - PAD_R;
    const VIEW_H = PAD_T + PLOT_H + PAD_B;
    const px = (hour: number) => PAD_L + (hour / level.hours) * PLOT_W;
    const py = (value: number) => PAD_T + PLOT_H - (value / level.ceiling) * PLOT_H;

    // Первый участок: замеры → границы на графике → вклад в сумму. Сузить
    // верхнюю границу ученик должен сам — это обычный ход раунда.
    const coachSeg = level.segments[0];
    const coachPick = run.picks[0];
    // narrow — сверху ещё запас; done — ровно по замеру; below / above — граница
    // зашла за замер, и вилка участка больше не гарантирована: вернуть её.
    const coachStep: 'narrow' | 'done' | 'below' | 'above' | null =
        coachOn && coachLevel && !revealed && !coachPick.split
            ? coachPick.high[0] < tightestHigh(coachSeg.whole) ? 'below'
                : coachPick.low[0] > tightestLow(coachSeg.whole) ? 'above'
                    : coachPick.high[0] === tightestHigh(coachSeg.whole) ? 'done' : 'narrow'
            : null;
    const closeCoach = () => {
        rainBracketSession.coachDone = true;
        setCoachOn(false);
    };
    // Смена шага подсказки меняет высоту карточки над кнопками: докручиваем
    // так, чтобы объяснение и нужная кнопка были на экране (под шапкой).
    const belowRef = useRef<HTMLDivElement | null>(null);
    const coachCardRef = useRef<HTMLDivElement | null>(null);
    const prevStepRef = useRef(coachStep);
    useEffect(() => {
        const prev = prevStepRef.current;
        prevStepRef.current = coachStep;
        if (prev === coachStep || prev === null || coachStep === null) return;
        if (coachStep === 'below') {
            // Блок «сверху» + объяснение: от строки «сверху» до конца объяснения.
            const box = belowRef.current;
            const row = box?.previousElementSibling as HTMLElement | null;
            (row ?? box)?.scrollIntoView?.({ block: 'nearest' });
            box?.scrollIntoView?.({ block: 'nearest' });
        } else if (prev === 'below') {
            coachCardRef.current?.scrollIntoView?.({ block: 'nearest' });
        }
    }, [coachStep]);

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
            <div ref={rulesRef} role="region" aria-label="Как играть" tabIndex={-1} data-rules-root className="card-soft p-6 sm:p-8 focus:outline-none">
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

                <IntroActions>
                    <button
                        type="button"
                        onClick={dismissIntro}
                        className="btn-3d h-11 w-full bg-macaw hover:brightness-105 border-macaw-shade text-white focus-visible:ring-macaw-light"
                    >
                        Понятно, к прогнозу
                    </button>
                    {/* Подсказка идёт на живом поле, поэтому после итога её не предлагаем. */}
                    {coachLevel && !coachOn && !revealed && (
                        <button
                            type="button"
                            data-testid="rain-coach-replay"
                            onClick={() => { setCoachOn(true); dismissIntro(); }}
                            className="mt-2 w-full h-11 rounded-2xl text-sm font-bold text-macaw-shade dark:text-macaw hover:bg-macaw/10 transition-colors"
                        >
                            Показать подсказку к первому участку ещё раз
                        </button>
                    )}
                </IntroActions>
                {coachLevel && revealed && (
                    <p data-testid="rain-coach-after" className="mt-3 text-center text-xs text-gray-500 dark:text-gray-400">
                        Подсказка к первому участку работает только на поле, до «Пустить дождь». Чтобы пройти её снова, начните новый раунд («Ещё раз») и откройте «?» — результат этого раунда уже сохранён.
                    </p>
                )}
            </div>
        );
    }

    const brokenPieces = new Set(problems.map((p) => `${p.from}-${p.to}`));

    return (
        <div className="space-y-3 sm:space-y-5">
            {/* — Шапка — */}
            <div className="card-soft p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                            Тир {level.tier} · {level.hours} ч · участков {level.segments.length}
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

            {/* — График — */}
            <div className="card-soft p-3 sm:p-5">
                <svg
                    ref={svgRef}
                    data-testid="rain-chart"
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
                    <text x={2} y={py(level.ceiling) + fs(4)} style={{ fontSize: fs(11) }} className="fill-gray-500 dark:fill-gray-400 font-bold">
                        {level.ceiling}
                    </text>
                    <text x={2} y={py(0) + fs(4)} style={{ fontSize: fs(11) }} className="fill-gray-500 dark:fill-gray-400 font-bold">0</text>

                    {/* вилка игрока: по прямоугольнику на каждый кусок */}
                    {level.segments.map((_, index) =>
                        piecesOf(level, run, index).map((piece, half) => {
                            const low = run.picks[index].low[half];
                            const high = run.picks[index].high[half];
                            const broken = revealed && brokenPieces.has(`${piece.from}-${piece.to}`);
                            const coached = coachStep !== null && index === 0;
                            return (
                                <rect
                                    key={`${piece.from}-${piece.to}`}
                                    data-testid={coached ? 'rain-coach-rect' : undefined}
                                    data-high={coached ? high : undefined}
                                    x={px(piece.from)} y={py(high)}
                                    width={px(piece.to) - px(piece.from)}
                                    height={Math.max(0, py(low) - py(high))}
                                    className={broken
                                        ? 'fill-cardinal/20 stroke-cardinal'
                                        : coached ? 'fill-bee/25 stroke-bee' : 'fill-macaw/20 stroke-macaw'}
                                    strokeWidth={coached ? 3 : 1.5}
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
                                cx={px(segment.from)} cy={py(level.intensity[segment.from])} r={fs(4)}
                                className="fill-gray-700 dark:fill-gray-200"
                            />
                            {run.picks[index].split && (
                                <circle
                                    cx={px(segment.mid)} cy={py(level.intensity[segment.mid])} r={fs(4)}
                                    className="fill-brand stroke-white dark:stroke-gray-800" strokeWidth={1.5}
                                />
                            )}
                        </g>
                    ))}
                    <circle
                        cx={px(level.hours)} cy={py(level.intensity[level.hours])} r={fs(4)}
                        className="fill-gray-700 dark:fill-gray-200"
                    />

                    {/* подсказка: замеры первого участка и их подписи */}
                    {coachStep !== null && [coachSeg.from, coachSeg.to].map((hour) => (
                        <g key={`coach-${hour}`} data-testid="rain-coach-dot">
                            <circle cx={px(hour)} cy={py(level.intensity[hour])} r={fs(7)}
                                className="fill-none stroke-bee" strokeWidth={fs(2.5)} />
                            {/* Подпись с подложкой (paint-order: обводка цветом карточки
                                под буквами) — читается поверх прямоугольника вилки. */}
                            <text x={px(hour) + fs(9)} y={py(level.intensity[hour]) - fs(8)}
                                data-testid="rain-coach-label"
                                style={{ fontSize: fs(12), paintOrder: 'stroke' }} strokeWidth={fs(3)} strokeLinejoin="round"
                                className="fill-gray-800 stroke-white dark:fill-gray-100 dark:stroke-gray-800 font-bold">
                                {level.intensity[hour]} мм/ч
                            </text>
                        </g>
                    ))}

                    {/* подписи часов и форма каждого участка */}
                    {level.segments.map((segment) => (
                        <g key={`axis-${segment.index}`}>
                            <text
                                x={px(segment.from)} y={py(0) + fs(15)} textAnchor="middle"
                                style={{ fontSize: fs(11) }} className="fill-gray-500 dark:fill-gray-400 font-bold"
                            >
                                {segment.from}
                            </text>
                            <text
                                x={(px(segment.from) + px(segment.to)) / 2} y={py(0) + fs(28)} textAnchor="middle"
                                style={{ fontSize: fs(12) }} className={`${SHAPE_TONE[segment.shape]} fill-current font-bold`}
                            >
                                {SHAPE_GLYPH[segment.shape]}
                            </text>
                        </g>
                    ))}
                    <text
                        x={px(level.hours)} y={py(0) + fs(15)} textAnchor="middle"
                        style={{ fontSize: fs(11) }} className="fill-gray-500 dark:fill-gray-400 font-bold"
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

                const coachHere = coachStep !== null && index === 0;
                const span0 = coachSeg.to - coachSeg.from;
                const lo0 = level.intensity[coachSeg.from];
                const hi0 = level.intensity[coachSeg.to];
                const tight0 = tightestHigh(coachSeg.whole);
                return (
                    <div key={segment.index} ref={index === 0 ? coachCardRef : undefined}
                        className={`card-soft p-4 sm:p-5 scroll-mt-20 ${coachHere ? 'ring-2 ring-bee' : ''}`}>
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
                                                className={`h-11 w-11 shrink-0 rounded-xl border-2 text-lg border-gray-200 dark:border-gray-600 font-extrabold text-gray-600 dark:text-gray-300 hover:border-macaw disabled:opacity-40 disabled:cursor-default${
                                                    index === 0 && ((coachStep === 'narrow' && bound === 'high') || (coachStep === 'above' && bound === 'low'))
                                                        ? ' ring-4 ring-bee animate-pulse' : ''
                                                }`}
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
                                                className={`h-11 w-11 shrink-0 rounded-xl border-2 text-lg border-gray-200 dark:border-gray-600 font-extrabold text-gray-600 dark:text-gray-300 hover:border-macaw disabled:opacity-40 disabled:cursor-default${
                                                    coachStep === 'below' && index === 0 && bound === 'high' ? ' ring-4 ring-bee animate-pulse' : ''
                                                }`}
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
                                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400 tabular-nums">
                                            {piece.from}–{piece.to} ч · замеры {level.intensity[piece.from]} и{' '}
                                            {level.intensity[piece.to]} мм/ч
                                        </div>
                                        <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
                                            <Stepper bound="low" />
                                            <Stepper bound="high" />
                                            {coachHere && coachStep !== 'below' && half === 0 && (
                                                <div data-testid="rain-coach" data-step={coachStep} role="status"
                                                    className="basis-full rounded-2xl border-2 border-bee bg-bee/10 p-3 text-sm text-gray-800 dark:text-gray-100">
                                                    {coachStep === 'narrow' ? (
                                                        <>
                                                            <p>
                                                                <b>Участок {coachSeg.from}–{coachSeg.to} ч:</b> {lo0} мм/ч в начале и {hi0} мм/ч в конце, дождь только
                                                                усиливается. Вклад — от {lo0} × {span0} = {mm(lo0 * span0)} до {hi0} × {span0} = {mm(hi0 * span0)} мм.
                                                                Сейчас сверху {coachPick.high[0]} — вклад до {mm(coachPick.high[0] * span0)} мм.
                                                            </p>
                                                            <p className="mt-1 font-bold">Нажмите ‹ у «сверху» — граница станет {tight0}.</p>
                                                            <button type="button" onClick={closeCoach} data-testid="rain-coach-skip"
                                                                className="mt-1 inline-flex min-h-11 items-center text-xs font-bold text-gray-500 dark:text-gray-400 hover:text-macaw">
                                                                Пропустить подсказку
                                                            </button>
                                                        </>
                                                    ) : coachStep === 'above' ? (
                                                        <>
                                                            <p>
                                                                <b>Снизу {coachPick.low[0]} — выше замера.</b> В начале участка дождь {lo0} мм/ч, значит
                                                                вклад может быть всего {lo0} × {span0} = {mm(lo0 * span0)} мм. Нижняя граница не может
                                                                быть больше самого слабого дождя.
                                                            </p>
                                                            <p className="mt-1 font-bold">Нажмите ‹ у «снизу» и опустите границу до {tightestLow(coachSeg.whole)}.</p>
                                                            <button type="button" onClick={closeCoach} data-testid="rain-coach-skip"
                                                                className="mt-1 inline-flex min-h-11 items-center text-xs font-bold text-gray-500 dark:text-gray-400 hover:text-macaw">
                                                                Пропустить подсказку
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <p>
                                                                <b>Пересчитано:</b> сверху {coachPick.high[0]}, вклад участка — {mm(coachPick.low[0] * span0)}…
                                                                {mm(coachPick.high[0] * span0)} мм, и прямоугольник на графике опустился до {coachPick.high[0]}.
                                                                Вилка всего сезона сузилась на {mm((level.ceiling - coachPick.high[0]) * span0)} мм.
                                                            </p>
                                                            <p className="mt-1">Остальные участки — ваши: на каждом та же логика.</p>
                                                            <button type="button" onClick={closeCoach} data-testid="rain-coach-done"
                                                                className="mt-2 h-11 px-4 rounded-xl text-sm font-bold bg-macaw text-white hover:brightness-105">
                                                                Понятно, дальше сам
                                                            </button>
                                                        </>
                                                    )}
                                                </div>
                                            )}
                                            {/* Верх ниже замера: причина — сразу под «сверху» и мигающей ›,
                                                а не в начале карточки: на телефоне то уходило под шапку. */}
                                            {coachStep === 'below' && index === 0 && half === 0 && (
                                                <div ref={belowRef} data-testid="rain-coach" data-step="below" role="status"
                                                    className="basis-full scroll-mt-20 rounded-2xl border-2 border-bee bg-bee/10 p-3 text-sm text-gray-800 dark:text-gray-100">
                                                    <p>
                                                        <b>Сверху {coachPick.high[0]} — ниже замера.</b> В конце участка дождь {hi0} мм/ч, значит
                                                        вклад может доходить до {hi0} × {span0} = {mm(hi0 * span0)} мм, а вилка обещает не больше
                                                        {' '}{mm(coachPick.high[0] * span0)} мм. Такая граница не гарантирована — участок засчитают как промах.
                                                    </p>
                                                    <p className="mt-1 font-bold">Нажмите › у «сверху» и поднимите границу до {tight0}.</p>
                                                    <button type="button" onClick={closeCoach} data-testid="rain-coach-skip"
                                                        className="mt-1 inline-flex min-h-11 items-center text-xs font-bold text-gray-500 dark:text-gray-400 hover:text-macaw">
                                                        Пропустить подсказку
                                                    </button>
                                                </div>
                                            )}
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

            {/* Проводка — под участками: на живом поле первый шаг подсказывает первый участок. */}
            {!coachOn && <FirstMoveHint gameId="rain_bracket" />}

            {!revealed && (
                <button
                    type="button"
                    onClick={handleReveal}
                    className="btn-3d h-11 w-full bg-macaw hover:brightness-105 border-macaw-shade text-white focus-visible:ring-macaw-light"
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
