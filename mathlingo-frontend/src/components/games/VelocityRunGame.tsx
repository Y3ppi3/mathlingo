// src/components/games/VelocityRunGame.tsx
//
// UI «Скорости на кончиках пальцев». Игрок задаёт скорость на каждой секунде
// маршрута, а график пути перестраивается на глазах: наклон звена — это и
// есть заданная скорость. Так производная и функция всё время рядом.
//
// Ограничения показываются списком с галочками СРАЗУ, а не после запуска:
// прятать их значило бы заставлять угадывать. Цена ошибки не в провале, а в
// ходах — эталон par достижим только если идти к нужной скорости напрямую.
//
// Вся математика — в чистом src/games/velocityRun. Компонент не ходит в API.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRulesDialog } from '../../hooks/useRulesDialog';
import {
    bumpSpeed, createRun, launch, reachableSegments, setSpeed, starsForRun,
    type RunState,
} from '../../games/velocityRun/engine';
import {
    checkProfile, pathSeries, MAX_SMOOTH_STEP,
    type Track, type Violation,
} from '../../games/velocityRun/track';
import { FirstMoveHint, FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';

export interface VelocityRunResult {
    stars: 1 | 2 | 3;
    moves: number;
    par: number;
    launches: number;
    timeMs: number;
}

interface VelocityRunGameProps {
    track: Track;
    bestStars?: number;
    hasNextLevel?: boolean;
    onSpeedChange?: (segment: number, speed: number) => void;
    onLaunch?: (passed: boolean) => void;
    onComplete?: (result: VelocityRunResult) => void;
    onExit?: (finished: boolean) => void;
    onNextLevel?: () => void;
    onRestart?: () => void;
}

// Вводный экран показываем один раз за сессию, а не на каждый маршрут.
let introSeenThisSession = false;

const starRow = (stars: number) => `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);

// — Геометрия графика —
const VIEW_W = 640;
const VIEW_H = 250;
const PAD_LEFT = 36;
const PAD_RIGHT = 16;
const PAD_TOP = 14;
const PAD_BOTTOM = 26;
const PLOT_W = VIEW_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = VIEW_H - PAD_TOP - PAD_BOTTOM;

interface Requirement {
    key: string;
    at: number;
    title: string;
    detail: string;
    met: boolean;
}

const VelocityRunGame = ({
    track, bestStars, hasNextLevel,
    onSpeedChange, onLaunch, onComplete, onExit, onNextLevel, onRestart,
}: VelocityRunGameProps) => {
    const [state, setState] = useState<RunState>(() => createRun(track));
    const [selected, setSelected] = useState(0);
    const [showIntro, setShowIntro] = useState(!introSeenThisSession);
    const rulesRef = useRulesDialog(showIntro, () => dismissIntro(), { modal: false });
    /** Позиция курьера во время анимации заезда (в участках, дробная). */
    const [runner, setRunner] = useState<number | null>(null);

    const startRef = useRef<number>(Date.now());
    const reportedRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    // Рекорд на момент входа: сохранение результата обновляет bestStars ещё до
    // отрисовки итога, и сравнение с живым значением всегда было бы ложным.
    const bestAtStart = useRef(bestStars ?? 0);

    useEffect(() => () => {
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    }, []);

    const series = useMemo(() => pathSeries(state.profile), [state.profile]);
    const problems = useMemo(() => checkProfile(track, state.profile), [track, state.profile]);

    /** Нарушения по участкам — для подсветки звеньев графика. Финиш отдельно:
     *  он относится к маршруту целиком, а не к последнему участку. */
    const brokenSegments = useMemo(() => {
        const set = new Set<number>();
        problems.forEach((p) => { if (p.kind !== 'finish') set.add(p.at); });
        return set;
    }, [problems]);

    const finishMet = !problems.some((p) => p.kind === 'finish');
    const done = state.status === 'done';
    const busy = runner !== null;

    const requirements = useMemo<Requirement[]>(() => {
        const list: Requirement[] = [];
        const broken = (kind: Violation['kind'], at: number) =>
            problems.some((p) => p.kind === kind && p.at === at);

        track.radars.forEach((radar) => list.push({
            key: `radar-${radar.at}`,
            at: radar.at,
            title: radar.label,
            detail: radar.lo === radar.hi
                ? `${radar.at}-я секунда — скорость ровно ${radar.lo}`
                : `${radar.at}-я секунда — скорость от ${radar.lo} до ${radar.hi}`,
            met: !broken('radar', radar.at),
        }));

        track.checkpoints.forEach((client) => list.push({
            key: `client-${client.at}`,
            at: client.at,
            title: client.label,
            detail: `отметка ${client.path} ровно к концу ${client.at}-й секунды`,
            met: !broken('checkpoint', client.at),
        }));

        track.smooth.forEach((at) => list.push({
            key: `ice-${at}`,
            at,
            title: 'Наледь',
            detail: `${at}-я секунда — скорость меняется не больше чем на ${MAX_SMOOTH_STEP}`,
            met: !broken('smooth', at),
        }));

        list.push({
            key: 'finish',
            at: track.segments + 1,
            title: 'Склад',
            detail: `отметка ${track.finish} в конце маршрута`,
            met: finishMet,
        });

        return list.sort((a, b) => a.at - b.at);
    }, [track, problems, finishMet]);

    const metCount = requirements.filter((r) => r.met).length;

    const report = (next: RunState) => {
        if (next.status !== 'done' || reportedRef.current) return;
        reportedRef.current = true;
        const stars = starsForRun(track, next);
        if (stars === 0) return;
        onComplete?.({
            stars,
            moves: next.moves,
            par: track.par,
            launches: next.launches,
            timeMs: Date.now() - startRef.current,
        });
    };

    const applySpeed = (index: number, speed: number) => {
        if (done || busy) return;
        const next = setSpeed(track, state, index, speed);
        if (next === state) return;
        setState(next);
        setSelected(index);
        onSpeedChange?.(index + 1, speed);
    };

    const applyBump = (index: number, delta: number) => {
        if (done || busy) return;
        const next = bumpSpeed(track, state, index, delta);
        if (next === state) return;
        setState(next);
        setSelected(index);
        onSpeedChange?.(index + 1, next.profile[index]);
    };

    const handleLaunch = () => {
        if (done || busy) return;
        const reach = reachableSegments(track, state);
        const next = launch(track, state);
        onLaunch?.(next.status === 'done');

        const duration = Math.max(500, reach * 320);
        const startedAt = performance.now();
        setRunner(0);

        const step = (now: number) => {
            const k = Math.min(1, (now - startedAt) / duration);
            setRunner(k * reach);
            if (k < 1) {
                rafRef.current = requestAnimationFrame(step);
                return;
            }
            rafRef.current = null;
            setRunner(null);
            setState(next);
            report(next);
        };
        rafRef.current = requestAnimationFrame(step);
    };

    const handleRestart = () => {
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
        reportedRef.current = false;
        startRef.current = Date.now();
        bestAtStart.current = bestStars ?? 0;
        setRunner(null);
        setSelected(0);
        setState(createRun(track));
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
                <div className="brand-icon-badge mb-4">🛵</div>
                <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white">
                    Скорость на кончиках пальцев
                </h2>
                <p className="mt-2 text-gray-600 dark:text-gray-300">
                    Вы задаёте скорость курьера на каждую секунду маршрута. График рядом —
                    это пройденный путь: наклон каждого звена и есть скорость, которую вы
                    поставили. Круче звено — быстрее едем.
                </p>

                <ul className="mt-5 space-y-3 text-sm text-gray-700 dark:text-gray-300">
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">📷</span>
                        <span>
                            <b>Радары смотрят на скорость.</b> «Не быстрее 1» — это про наклон
                            одного конкретного звена, а не про весь маршрут.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">📍</span>
                        <span>
                            <b>Клиенты смотрят на путь.</b> Оказаться на нужной отметке в нужную
                            секунду — это уже про высоту графика, то есть про сумму скоростей.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">🧊</span>
                        <span>
                            <b>Наледь не даёт рвать скорость.</b> На таких секундах скорость
                            меняется не больше чем на {MAX_SMOOTH_STEP} за раз.
                        </span>
                    </li>
                    <li className="flex gap-3">
                        <span className="text-lg leading-none">⭐</span>
                        <span>
                            <b>Три звезды — за точность, не за скорость реакции.</b> Ход — это
                            одно изменение скорости. Провала нет: запуск с ошибкой ничего не
                            отнимает, он просто показывает, где маршрут разошёлся.
                        </span>
                    </li>
                </ul>

                {/* Шаги первого хода — здесь же, чтобы их можно было перечитать
                кнопкой «?», а не только поймать один раз в подсказке. */}
                <div className="mt-4">
                    <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">Первый ход</p>
                    <FirstMoveSteps gameId="velocity_run" />
                </div>

                <TeachesNote gameId="velocity_run" />

                <IntroActions>
                    <button
                        type="button"
                        onClick={dismissIntro}
                        className="btn-3d w-full bg-feather hover:brightness-105 border-feather-shade text-white focus-visible:ring-feather-light"
                    >
                        Понятно, к маршруту
                    </button>
                </IntroActions>
            </div>
        );
    }

    // — График —
    const graphMax = Math.max(
        track.finish + 2,
        ...series,
        ...track.checkpoints.map((c) => c.path),
        4,
    );
    const px = (segment: number) => PAD_LEFT + (segment / track.segments) * PLOT_W;
    const py = (path: number) => PAD_TOP + PLOT_H - (Math.max(0, path) / graphMax) * PLOT_H;

    const runnerPoint = (() => {
        if (runner === null) return null;
        const whole = Math.min(Math.floor(runner), track.segments - 1);
        const frac = runner - whole;
        const path = series[whole] + frac * state.profile[whole];
        return { x: px(whole + frac), y: py(path) };
    })();

    const icy = new Set(track.smooth);
    const speedsDesc = [...track.speeds].slice().reverse();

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
            <FirstMoveHint gameId="velocity_run" />
            {/* — Шапка — */}
            <div className="card-soft p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                            Тир {track.tier} · маршрут на {track.segments} с
                        </div>
                        <h2 className="text-xl font-extrabold text-gray-900 dark:text-white">{track.title}</h2>
                        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{track.story}</p>
                    </div>
                    <div className="flex items-center gap-5 shrink-0">
                        {bestAtStart.current > 0 && (
                            <span className="text-sm font-bold text-bee" title="Ваш лучший результат">
                                рекорд {starRow(bestAtStart.current)}
                            </span>
                        )}
                        <div className="text-right">
                            <div className="text-xs font-bold text-gray-500 dark:text-gray-400">ХОДЫ</div>
                            <div className={`mt-1 text-lg font-extrabold ${
                                state.moves <= track.par
                                    ? 'text-feather-shade dark:text-feather'
                                    : 'text-fox'
                            }`}>
                                {state.moves}
                                <span className="text-sm font-bold text-gray-400"> / {track.par}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* — График пути — */}
            <div className="card-soft p-4 sm:p-5">
                <div className="flex items-baseline justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        График пути
                    </span>
                    <span className="text-[11px] font-bold text-gray-400 dark:text-gray-500">
                        наклон звена = скорость
                    </span>
                </div>

                <svg
                    viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                    className="mt-2 w-full"
                    role="img"
                    aria-label={`График пути: ${series.join(', ')}`}
                >
                    {/* зоны радаров */}
                    {track.radars.map((radar) => (
                        <rect
                            key={`band-${radar.at}`}
                            x={px(radar.at - 1)}
                            y={PAD_TOP}
                            width={px(radar.at) - px(radar.at - 1)}
                            height={PLOT_H}
                            className="fill-macaw/10"
                        />
                    ))}
                    {/* наледь */}
                    {track.smooth.map((at) => (
                        <rect
                            key={`ice-${at}`}
                            x={px(at - 1)}
                            y={PAD_TOP}
                            width={px(at) - px(at - 1)}
                            height={PLOT_H}
                            className="fill-brand/10"
                        />
                    ))}

                    {/* сетка по секундам */}
                    {Array.from({ length: track.segments + 1 }, (_, i) => (
                        <line
                            key={`grid-${i}`}
                            x1={px(i)} y1={PAD_TOP} x2={px(i)} y2={PAD_TOP + PLOT_H}
                            className="stroke-gray-200 dark:stroke-gray-700"
                            strokeWidth={1}
                        />
                    ))}
                    <line
                        x1={PAD_LEFT} y1={PAD_TOP + PLOT_H} x2={VIEW_W - PAD_RIGHT} y2={PAD_TOP + PLOT_H}
                        className="stroke-gray-300 dark:stroke-gray-600"
                        strokeWidth={2}
                    />

                    {/* подписи осей */}
                    <text x={4} y={py(0) + 4} className="fill-gray-400 text-[11px] font-bold">0</text>
                    <text x={4} y={py(graphMax) + 10} className="fill-gray-400 text-[11px] font-bold">
                        {graphMax}
                    </text>
                    {Array.from({ length: track.segments }, (_, i) => (
                        <text
                            key={`tick-${i}`}
                            x={(px(i) + px(i + 1)) / 2}
                            y={VIEW_H - 8}
                            textAnchor="middle"
                            className="fill-gray-400 text-[11px] font-bold"
                        >
                            {i + 1}с
                        </text>
                    ))}

                    {/* звенья пути, по одному — цвет показывает, сходится ли участок */}
                    {state.profile.map((_, i) => (
                        <line
                            key={`leg-${i}`}
                            x1={px(i)} y1={py(series[i])}
                            x2={px(i + 1)} y2={py(series[i + 1])}
                            className={
                                brokenSegments.has(i + 1)
                                    ? 'stroke-fox'
                                    : selected === i
                                        ? 'stroke-brand'
                                        : 'stroke-feather'
                            }
                            strokeWidth={selected === i ? 5 : 4}
                            strokeLinecap="round"
                        />
                    ))}
                    {series.map((path, i) => (
                        <circle
                            key={`dot-${i}`}
                            cx={px(i)} cy={py(path)} r={3.5}
                            className="fill-white stroke-gray-400 dark:fill-gray-800"
                            strokeWidth={2}
                        />
                    ))}

                    {/* клиенты */}
                    {track.checkpoints.map((client) => (
                        <g key={`cp-${client.at}`}>
                            <circle
                                cx={px(client.at)} cy={py(client.path)} r={8}
                                className={
                                    series[client.at] === client.path
                                        ? 'fill-feather/20 stroke-feather-shade'
                                        : 'fill-macaw/20 stroke-macaw'
                                }
                                strokeWidth={2.5}
                            />
                            <text
                                x={px(client.at)} y={py(client.path) - 14}
                                textAnchor="middle"
                                className="fill-gray-500 dark:fill-gray-400 text-[11px] font-bold"
                            >
                                {client.path}
                            </text>
                        </g>
                    ))}

                    {/* склад */}
                    {/* Флаг подписывает пунктир финиша слева — у правого края он
                        налезал бы на конечную точку маршрута. */}
                    <text
                        x={PAD_LEFT + 4} y={py(track.finish) - 6}
                        textAnchor="start"
                        className="text-[15px]"
                    >
                        🏁
                    </text>
                    <line
                        x1={PAD_LEFT} y1={py(track.finish)} x2={VIEW_W - PAD_RIGHT} y2={py(track.finish)}
                        className={finishMet ? 'stroke-feather' : 'stroke-gray-300 dark:stroke-gray-600'}
                        strokeWidth={1.5}
                        strokeDasharray="5 5"
                    />

                    {/* курьер во время заезда */}
                    {runnerPoint && (
                        <circle
                            cx={runnerPoint.x} cy={runnerPoint.y} r={7}
                            className="fill-fox stroke-fox-shade"
                            strokeWidth={2}
                        />
                    )}
                </svg>
            </div>

            <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
                {/* — Профиль скоростей — */}
                <div className="card-soft p-5">
                    <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Скорость по секундам
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                        {state.profile.map((speed, i) => {
                            const bad = brokenSegments.has(i + 1);
                            const active = selected === i;
                            return (
                                <div key={i} className="flex flex-col items-center gap-1">
                                    <button
                                        type="button"
                                        aria-label={`Быстрее на ${i + 1}-й секунде`}
                                        disabled={done || busy}
                                        onClick={() => applyBump(i, 1)}
                                        className="h-11 w-12 rounded-lg text-xs font-bold text-gray-400 hover:text-brand hover:bg-brand/10 disabled:opacity-40 transition-colors"
                                    >
                                        ▲
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`Участок ${i + 1}, скорость ${speed}`}
                                        disabled={done || busy}
                                        onClick={() => setSelected(i)}
                                        className={`w-12 rounded-xl border-2 py-2 text-center font-extrabold tabular-nums transition-colors ${
                                            bad
                                                ? 'border-fox bg-fox/10 text-fox'
                                                : active
                                                    ? 'border-brand bg-brand/10 text-brand'
                                                    : 'border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100'
                                        } ${done || busy ? 'opacity-70' : 'hover:border-brand'}`}
                                    >
                                        {signed(speed)}
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`Медленнее на ${i + 1}-й секунде`}
                                        disabled={done || busy}
                                        onClick={() => applyBump(i, -1)}
                                        className="h-11 w-12 rounded-lg text-xs font-bold text-gray-400 hover:text-brand hover:bg-brand/10 disabled:opacity-40 transition-colors"
                                    >
                                        ▼
                                    </button>
                                    <span className={`text-[10px] font-bold ${
                                        icy.has(i + 1) ? 'text-brand' : 'text-gray-400 dark:text-gray-500'
                                    }`}>
                                        {icy.has(i + 1) ? '🧊' : `${i + 1}с`}
                                    </span>
                                </div>
                            );
                        })}
                    </div>

                    {/* Палитра выбранного участка: один клик вместо череды стрелок.
                        Стоит ровно столько же ходов — иначе эталон был бы подарком. */}
                    <div className="mt-4 border-t-2 border-gray-100 dark:border-gray-700 pt-3">
                        <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400">
                            Скорость на {selected + 1}-й секунде
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2">
                            {speedsDesc.map((speed) => (
                                <button
                                    key={speed}
                                    type="button"
                                    disabled={done || busy}
                                    onClick={() => applySpeed(selected, speed)}
                                    className={`min-h-11 min-w-11 rounded-xl border-2 px-3 py-1.5 text-sm font-extrabold tabular-nums transition-colors ${
                                        state.profile[selected] === speed
                                            ? 'border-brand bg-brand text-white'
                                            : 'border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:border-brand'
                                    } disabled:opacity-50`}
                                >
                                    {signed(speed)}
                                </button>
                            ))}
                        </div>
                    </div>

                    {!done && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={handleLaunch}
                            className="btn-3d mt-5 h-11 w-full bg-feather hover:brightness-105 border-feather-shade text-white disabled:opacity-60 focus-visible:ring-feather-light"
                        >
                            {busy ? 'Едем…' : 'Запуск ▶'}
                        </button>
                    )}

                    {state.lastViolation && !busy && !done && (
                        <div className="mt-3 rounded-2xl border-2 border-fox bg-fox/10 p-3">
                            <div className="text-xs font-bold uppercase tracking-wider text-fox">
                                Заезд остановился на {state.lastViolation.at}-й секунде
                            </div>
                            <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
                                {state.lastViolation.message}
                            </p>
                        </div>
                    )}
                </div>

                {/* — Чек-лист маршрута — */}
                <div className="card-soft p-5">
                    <div className="flex items-baseline justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                            Условия
                        </span>
                        <span className="text-sm font-extrabold text-gray-700 dark:text-gray-200">
                            {metCount} из {requirements.length}
                        </span>
                    </div>

                    <ul className="mt-3 space-y-2">
                        {requirements.map((req) => (
                            <li
                                key={req.key}
                                className={`flex gap-2.5 rounded-xl border-2 p-2.5 transition-colors ${
                                    req.met
                                        ? 'border-feather/50 bg-feather/10'
                                        : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800'
                                }`}
                            >
                                <span className={`text-sm font-extrabold leading-5 ${
                                    req.met ? 'text-feather-shade dark:text-feather' : 'text-gray-300 dark:text-gray-600'
                                }`}>
                                    {req.met ? '✓' : '○'}
                                </span>
                                <span className="min-w-0">
                                    <span className="block text-sm font-bold text-gray-800 dark:text-gray-100">
                                        {req.title}
                                    </span>
                                    <span className="block text-[11px] leading-snug text-gray-500 dark:text-gray-400">
                                        {req.detail}
                                    </span>
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>

            {/* — Итог — */}
            {done && (
                <div className="card-soft p-6">
                    <div className="text-3xl text-bee">{starRow(starsForRun(track, state))}</div>
                    <h3 className="mt-2 text-xl font-extrabold text-gray-900 dark:text-white">
                        {state.moves <= track.par ? 'Идеальный маршрут!' : 'Заказ доставлен'}
                    </h3>
                    <p className="mt-1 text-gray-600 dark:text-gray-300">
                        {state.moves <= track.par
                            ? `Каждая скорость поставлена сразу верно — ${state.moves} ходов, меньше и не бывает.`
                            : `Ходов: ${state.moves}, эталон — ${track.par}. Лишние ходы набегают, когда скорость сначала ставят наугад, а потом правят.`}
                    </p>

                    {starsForRun(track, state) > bestAtStart.current && (
                        <p className="mt-2 font-bold text-feather-shade dark:text-feather">Новый личный рекорд!</p>
                    )}

                    <div className="mt-4 rounded-2xl bg-gray-50 dark:bg-gray-800 p-3">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                            Профиль скорости
                        </div>
                        <div className="mt-1 font-mono text-sm font-bold text-gray-700 dark:text-gray-200 tabular-nums">
                            {state.profile.map(signed).join('  ')}
                        </div>
                        <div className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                            Путь: {series.join(' → ')}
                        </div>
                    </div>

                    <div className="mt-5 flex flex-wrap gap-3">
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий маршрут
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
                            К маршрутам
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default VelocityRunGame;
