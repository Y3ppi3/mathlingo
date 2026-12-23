// src/components/games/EigenFateGame.tsx
//
// UI режима «Приговор» для «Стрелки Судьбы» — тиры 3–4 роадмапа «Собственные
// частоты». Базовый режим спрашивает «куда придёт стрелка», и это единственный
// вопрос, который на таких матрицах бессмыслен: приходить ей некуда. Поэтому
// вопрос другой — какого ТИПА судьба, а уже потом уточнение числом.
//
// Порядок нарочно такой: приговор выносится вслепую, тики запускаются после.
// Иначе достаточно посмотреть — и думать не нужно. Это и крючок: жмёшь
// «Пустить тики» и смотришь, права ли твоя ставка.
//
// Шпаргалка с тремя судьбами висит на экране всегда: набор случаев конечен и
// известен, прятать его — значит проверять память, а не понимание.
//
// Вся математика — в чистом src/games/eigenArrow/fate.ts. Сеть — на странице.
import { useEffect, useMemo, useRef, useState } from 'react';
import { RulesFooter, RulesModal } from './RulesModal';
import { type Mat2, type Vec2 } from '../../games/eigenArrow/vector';
import {
    ACCURATE_DEG, KIND_TITLE, REFINE_LABEL, SHOWN_TICKS,
    judge, lineDiffDeg, lineOrbit,
    type FateKind, type FateLevel, type Judgement,
} from '../../games/eigenArrow/fate';
import { CX, CY, R, angleFromClick, arrowHead, point } from './eigenDial';
import { TeachesNote } from './GameGuideParts';

interface EigenFateGameProps {
    level: FateLevel;
    bestMetric?: number | null; // прошлый рекорд: промах уточнения в градусах
    hasNextLevel?: boolean;
    onVerdict?: (kind: FateKind) => void;
    onComplete?: (result: { stars: 0 | 1 | 2 | 3; errorDeg: number; correct: boolean; timeMs: number }) => void;
    onExit?: (solved: boolean) => void;
    onNextLevel?: () => void;
}

// Вводный экран — один раз за сессию, а не на каждый уровень.
let introSeenThisSession = false;

const KINDS: FateKind[] = ['settles', 'alternates', 'spins'];

const KIND_ICON: Record<FateKind, string> = {
    settles: '🧭',
    alternates: '🔁',
    spins: '🌀',
};

/** Как узнать уточнение — та самая шпаргалка, что висит на экране. */
const KIND_HOWTO: Record<FateKind, string> = {
    settles: '|λ₁| > |λ₂| или кратный корень. Линия — собственный вектор при наибольшем |λ|. Если A = λ·I, линия там же, где старт.',
    alternates: 'λ и −λ: след tr = 0 и det < 0. Вторая линия — это направление A·(старт).',
    spins: 'Комплексные λ: tr² < 4·det. Для A = [[a, −b], [b, a]] поворот за тик равен углу вектора (a, b).',
};

/**
 * Что означает золотая линия в разборе. Зависит от ИСТИННОЙ судьбы: у «одной
 * линии» это конец пути, а у вращения — всего один тик вперёд. Без подписи одна
 * и та же линия читалась бы как одно и то же в трёх разных смыслах.
 */
const TRUE_LEGEND: Record<FateKind, string> = {
    settles: 'золотая линия — судьба, к которой стрелка приходит',
    alternates: 'золотая линия — вторая из двух, между которыми стрелка ходит',
    spins: 'золотая линия — куда стрелка уходит за один тик',
};

const PLAYBACK_MS = 420;

const EigenFateGame = ({
    level, bestMetric, hasNextLevel, onVerdict, onComplete, onExit, onNextLevel,
}: EigenFateGameProps) => {
    const A = useMemo(() => level.matrix as unknown as Mat2, [level.matrix]);
    const start = useMemo(() => level.start as unknown as Vec2, [level.start]);
    const orbit = useMemo(() => lineOrbit(A, start, SHOWN_TICKS), [A, start]);
    const startAngle = orbit[0];

    const [phase, setPhase] = useState<'verdict' | 'playing' | 'done'>('verdict');
    const [kind, setKind] = useState<FateKind | null>(null);
    const [refineDeg, setRefineDeg] = useState<number>(() => Math.round(startAngle));
    const [tickIndex, setTickIndex] = useState(0);
    const [result, setResult] = useState<Judgement | null>(null);

    const [showIntro, setShowIntro] = useState(!introSeenThisSession);

    const startedAt = useRef<number>(Date.now());

    // Проигрывание тиков после приговора. Таймер живёт только в фазе playing и
    // снимается при уходе — иначе результат «доедет» на уже закрытом уровне.
    useEffect(() => {
        if (phase !== 'playing') return;
        if (tickIndex >= SHOWN_TICKS) {
            const judged = judge(level.fate, { kind: kind!, refineDeg });
            setResult(judged);
            setPhase('done');
            onComplete?.({
                stars: judged.stars,
                errorDeg: judged.refineErrorDeg,
                correct: judged.verdictCorrect,
                timeMs: Date.now() - startedAt.current,
            });
            return;
        }
        const timer = setTimeout(() => setTickIndex((t) => t + 1), PLAYBACK_MS);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [phase, tickIndex]);

    const dismissIntro = () => {
        introSeenThisSession = true;
        setShowIntro(false);
        startedAt.current = Date.now();
    };

    const launch = () => {
        if (phase !== 'verdict' || !kind) return;
        onVerdict?.(kind);
        setTickIndex(0);
        setPhase('playing');
    };

    const skip = () => {
        if (phase === 'playing') setTickIndex(SHOWN_TICKS);
    };

    const restart = () => {
        setPhase('verdict');
        setKind(null);
        setRefineDeg(Math.round(startAngle));
        setTickIndex(0);
        setResult(null);
        startedAt.current = Date.now();
    };

    // Пунктир игрока — всегда ЛИНИЯ на циферблате. Для «одной линии» и «двух по
    // очереди» игрок называет линию напрямую; для вращения он называет поворот,
    // поэтому рисуем, куда стрелка уедет за один тик — то же число, но видимое.
    const guessLine = kind === 'spins' ? (startAngle + refineDeg) % 180 : refineDeg;
    const trueLine = level.fate.kind === 'spins'
        ? (startAngle + level.fate.refineDeg) % 180
        : level.fate.refineDeg;

    const guessCaption = kind === 'spins'
        ? 'Пунктир — куда стрелка уедет за один тик при таком повороте.'
        : kind === 'alternates'
            ? 'Пунктир — вторая линия, между которыми стрелка ходит.'
            : kind === 'settles'
                ? 'Пунктир — линия, к которой, по-твоему, стрелка придёт.'
                : 'Сначала вынеси приговор — потом уточнишь его числом.';

    const curAngle = phase === 'verdict' ? startAngle : orbit[Math.min(tickIndex, SHOWN_TICKS)];
    const [gx1, gy1] = point(guessLine, R);
    const [gx2, gy2] = point(guessLine, -R);
    const guessColor = result
        ? (result.verdictCorrect && result.refineErrorDeg <= ACCURATE_DEG ? '#58CC02' : '#FF9600')
        : '#94a3b8';

    const aimByClick = (e: React.MouseEvent<SVGSVGElement>) => {
        if (phase !== 'verdict' || !kind) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const clicked = Math.round(angleFromClick(e.clientX, e.clientY, rect));
        // Для вращения клик задаёт не линию, а поворот от старта до неё.
        setRefineDeg(kind === 'spins' ? Math.round(((clicked - startAngle) % 180 + 180) % 180) : clicked);
    };

    const newRecord = result?.verdictCorrect
        && (bestMetric == null || result.refineErrorDeg < bestMetric);

    return (
        <div className="max-w-xl mx-auto">
            {/* Вводный экран «как играть» */}
            {showIntro && (
                // Правила: текст прокручивается в окне, «Понятно» закреплена внизу;
                // шапка и поле под окном недоступны (inert) — см. RulesModal.
                <RulesModal onClose={() => dismissIntro()}>
                    <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">Когда судьбы нет</h3>
                    <div className="mt-3 space-y-3 text-sm text-gray-600 dark:text-gray-300">
                        <p><span className="font-medium text-gray-900 dark:text-white">🧭 Идея:</span> в основном режиме стрелка всегда приходила к одной линии. Но так бывает не у всякой матрицы: бывает, что она вечно ходит между двумя линиями или крутится без остановки.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">⚖️ Цель:</span> вынести матрице приговор — какого типа у неё судьба, — и уточнить его числом.</p>
                        <p><span className="font-medium text-gray-900 dark:text-white">🕹 Ход игры:</span></p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li><b>Приговор</b> — один из трёх</li>
                            <li><b>Уточнение</b> — угол (что именно, зависит от приговора)</li>
                            <li><b>Пустить тики</b> — и смотришь, права ли ставка</li>
                        </ul>
                        <p><span className="font-medium text-gray-900 dark:text-white">⭐ Звёзды:</span> главное — тип судьбы. Ошибся в нём — уточнение уже ничего не значит, зато будет разбор.</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Смотреть тики до приговора нельзя — иначе думать не нужно. Шпаргалка с тремя судьбами висит на экране всегда.</p>
                    </div>
                    <TeachesNote gameId="eigen_arrow" />

                    <RulesFooter>
                        <button
                            type="button"
                            onClick={dismissIntro}
                            className="btn-3d mt-5 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                        >
                            Понятно, поехали
                        </button>
                    </RulesFooter>
                </RulesModal>
            )}

            {/* Верхняя панель */}
            <div className="flex items-center justify-between mb-3">
                <button
                    type="button"
                    onClick={() => onExit?.(!!result)}
                    className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                >
                    ← К уровням
                </button>
                <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <span>Тир {level.tier}</span>
                    {typeof bestMetric === 'number' && (
                        <span className="text-gray-400 dark:text-gray-500">· рекорд {bestMetric}°</span>
                    )}
                    <button
                        type="button"
                        onClick={() => setShowIntro(true)}
                        aria-label="Как играть"
                        className="h-11 w-11 -my-2.5 sm:my-0 sm:h-6 sm:w-6 shrink-0 rounded-full border-2 border-gray-200 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:border-brand hover:text-brand transition-colors"
                    >
                        ?
                    </button>
                </div>
            </div>

            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">{level.title}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">{level.story}</p>

            {/* Матрица и старт — всегда на виду */}
            <div className="mb-3 flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700">
                <span className="text-sm text-gray-600 dark:text-gray-300">
                    ⚖️ Что будет со стрелкой, если тикать вечно?
                </span>
                <div className="shrink-0 font-mono text-xs text-gray-500 dark:text-gray-400 leading-tight" aria-label="Матрица A и стартовая стрелка">
                    <div>A = [{level.matrix[0][0]} {level.matrix[0][1]}]</div>
                    <div className="pl-[1.7rem]">[{level.matrix[1][0]} {level.matrix[1][1]}]</div>
                    <div className="mt-1">старт ({level.start[0]}, {level.start[1]}) = {startAngle.toFixed(1)}°</div>
                </div>
            </div>

            {/* Циферблат */}
            <div className="p-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 flex justify-center">
                <svg
                    viewBox="0 0 300 300"
                    className={`w-full max-w-[320px] ${phase === 'verdict' && kind ? 'cursor-crosshair' : ''}`}
                    onClick={aimByClick}
                >
                    <circle cx={CX} cy={CY} r={R} className="fill-none stroke-gray-200 dark:stroke-gray-700" strokeWidth={2} />
                    <line x1={CX - R} y1={CY} x2={CX + R} y2={CY} className="stroke-gray-100 dark:stroke-gray-800" strokeWidth={1} />
                    <line x1={CX} y1={CY - R} x2={CX} y2={CY + R} className="stroke-gray-100 dark:stroke-gray-800" strokeWidth={1} />

                    {/* След пройденных линий — видно, ходит стрелка по кругу или по паре */}
                    {phase !== 'verdict' && orbit.slice(0, tickIndex + 1).map((a, i) => (
                        <line
                            key={`trail-${i}`}
                            x1={point(a, R - 2)[0]} y1={point(a, R - 2)[1]}
                            x2={point(a, -(R - 2))[0]} y2={point(a, -(R - 2))[1]}
                            className="stroke-brand" strokeWidth={1} opacity={0.14}
                        />
                    ))}

                    {/* Истина — раскрывается после разбора. Толще пунктира, чтобы
                        при точном попадании читалась как ореол под ним, а не
                        пропадала под линией игрока. */}
                    {result && (
                        <line
                            x1={point(trueLine, R)[0]} y1={point(trueLine, R)[1]}
                            x2={point(trueLine, -R)[0]} y2={point(trueLine, -R)[1]}
                            stroke="#FFC800" strokeWidth={6} strokeLinecap="round" opacity={0.9}
                        />
                    )}

                    {/* Пунктир игрока. При неверном приговоре не рисуем вовсе:
                        его число значит уже не то, что золотая линия, и рядом
                        они читались бы как сравнимые — а они несравнимы. */}
                    {kind && (!result || result.verdictCorrect) && (
                        <line
                            x1={gx1} y1={gy1} x2={gx2} y2={gy2}
                            stroke={guessColor} strokeWidth={2.5} strokeDasharray="7 6" strokeLinecap="round"
                        />
                    )}

                    {/* Текущая стрелка */}
                    <line
                        x1={CX} y1={CY} x2={point(curAngle, R - 6)[0]} y2={point(curAngle, R - 6)[1]}
                        stroke={result ? '#58CC02' : '#6366F1'} strokeWidth={4} strokeLinecap="round"
                        style={{ transition: 'all 260ms ease' }}
                    />
                    <polygon
                        points={arrowHead(curAngle)}
                        fill={result ? '#58CC02' : '#6366F1'}
                        style={{ transition: 'all 260ms ease' }}
                    />
                    <circle cx={CX} cy={CY} r={5} className="fill-gray-400 dark:fill-gray-500" />
                </svg>
            </div>

            {result && (
                <div className="mt-2 text-xs text-center text-gray-500 dark:text-gray-400">
                    <span className="text-bee font-bold">━</span> {TRUE_LEGEND[level.fate.kind]}
                    {result.verdictCorrect && <> · <span className="font-bold">┄</span> твоё уточнение</>}
                </div>
            )}

            {phase === 'playing' && (
                <div className="mt-3 flex items-center justify-between text-sm">
                    <span className="text-gray-600 dark:text-gray-300">
                        Тик {tickIndex} из {SHOWN_TICKS} · сейчас {curAngle.toFixed(1)}°
                    </span>
                    <button
                        type="button"
                        onClick={skip}
                        className="text-brand dark:text-brand-light hover:underline"
                    >
                        Промотать →
                    </button>
                </div>
            )}

            {/* Фаза приговора */}
            {phase === 'verdict' && (
                <>
                    <div className="mt-3 space-y-2">
                        {KINDS.map((k) => (
                            <button
                                key={k}
                                type="button"
                                aria-pressed={kind === k}
                                onClick={() => setKind(k)}
                                className={`w-full text-left p-3 rounded-2xl border-2 transition-colors ${
                                    kind === k
                                        ? 'border-brand bg-brand/10'
                                        : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-brand/50'
                                }`}
                            >
                                <div className="flex items-center gap-2">
                                    <span aria-hidden="true">{KIND_ICON[k]}</span>
                                    <span className="font-medium text-gray-900 dark:text-white text-sm">{KIND_TITLE[k]}</span>
                                </div>
                                <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">{KIND_HOWTO[k]}</div>
                            </button>
                        ))}
                    </div>

                    {kind && (
                        <div className="mt-3 p-3 rounded-2xl border-2 border-brand/30 bg-brand/5 animate-pop-in">
                            <div className="flex items-center justify-between text-sm text-gray-600 dark:text-gray-300 mb-1">
                                <span>{REFINE_LABEL[kind]}</span>
                                <span className="font-mono text-gray-900 dark:text-white">{refineDeg}°</span>
                            </div>
                            <input
                                type="range" min={0} max={179} value={refineDeg}
                                onChange={(e) => setRefineDeg(Number(e.target.value))}
                                aria-label={REFINE_LABEL[kind]}
                                className="w-full accent-brand"
                            />
                            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{guessCaption}</p>
                            <button
                                type="button"
                                onClick={launch}
                                className="btn-3d mt-3 w-full bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm py-2.5 focus-visible:ring-brand-light"
                            >
                                Пустить тики →
                            </button>
                        </div>
                    )}

                    {!kind && (
                        <p className="mt-3 text-sm text-center text-gray-500 dark:text-gray-400">
                            {guessCaption}
                        </p>
                    )}
                </>
            )}

            {/* Разбор */}
            {result && (
                <div className={`mt-6 p-6 rounded-3xl border-2 text-center animate-pop-in ${
                    result.verdictCorrect ? 'border-feather/40 bg-feather/5' : 'border-macaw/40 bg-macaw/5'
                }`}>
                    <div className={`text-3xl mb-2 ${result.stars > 0 ? 'text-bee' : 'text-gray-300 dark:text-gray-600'}`}>
                        {'★'.repeat(result.stars)}{'☆'.repeat(3 - result.stars)}
                    </div>
                    <div className="font-extrabold text-gray-900 dark:text-white">
                        {result.verdictCorrect
                            ? `Приговор верный: ${KIND_TITLE[level.fate.kind].toLowerCase()}`
                            : `Здесь другая судьба: ${KIND_TITLE[level.fate.kind].toLowerCase()}`}
                    </div>

                    <div className="text-sm mt-1">
                        {!result.verdictCorrect
                            ? <span className="text-macaw-shade dark:text-macaw">Ничего страшного — посмотри разбор и попробуй ещё раз.</span>
                            : result.mirrored
                                ? <span className="text-fox">Величина поворота верная, а сторона — нет: знак b задаёт направление.</span>
                                : result.refineErrorDeg <= ACCURATE_DEG
                                    ? <span className="text-feather-shade dark:text-feather font-bold">🎯 И уточнение в точку!</span>
                                    : newRecord
                                        ? <span className="text-feather-shade dark:text-feather font-bold">🏆 Новый личный рекорд по точности!</span>
                                        : <span className="text-gray-500 dark:text-gray-400">Промах уточнения: {result.refineErrorDeg.toFixed(1)}°</span>}
                    </div>

                    {result.verdictCorrect && (
                        <div className="mt-3 text-xs text-gray-500 dark:text-gray-400 space-x-3">
                            <span>Твоё уточнение: {refineDeg}°</span>
                            <span>Верное: {level.fate.refineDeg.toFixed(1)}°</span>
                        </div>
                    )}

                    <p className="mt-4 text-sm text-gray-600 dark:text-gray-300 text-left">{level.fate.why}</p>
                    <p className="mt-1 text-xs text-gray-400 dark:text-gray-500 text-left">{level.fate.lambda}</p>

                    {/* Лента тиков — видно, что стрелка делала на самом деле.
                        Совпавшие с золотой линией красим золотым: на «двух по
                        очереди» сразу видно чередование, которое по одному
                        наклону штриха не читается (там всего 18° разницы). */}
                    <div className="mt-4 flex flex-wrap gap-2 justify-center">
                        {orbit.map((a, i) => (
                            <div key={`strip-${i}`} className="flex flex-col items-center">
                                <svg viewBox="0 0 24 24" className="w-7 h-7" aria-hidden="true">
                                    <line
                                        x1={12 - 10 * Math.cos(a * Math.PI / 180)} y1={12 + 10 * Math.sin(a * Math.PI / 180)}
                                        x2={12 + 10 * Math.cos(a * Math.PI / 180)} y2={12 - 10 * Math.sin(a * Math.PI / 180)}
                                        className={lineDiffDeg(a, trueLine) < 2 ? 'stroke-bee' : 'stroke-brand'}
                                        strokeWidth={2.5} strokeLinecap="round"
                                    />
                                </svg>
                                <span className="text-[10px] text-gray-400 dark:text-gray-500">{i}</span>
                            </div>
                        ))}
                    </div>
                    <div className="mt-1 text-[11px] text-gray-400 dark:text-gray-500">
                        Линии стрелки на тиках 0…{SHOWN_TICKS}; золотым — те, что легли на золотую линию
                    </div>

                    <div className="mt-6 flex flex-wrap gap-2 justify-center">
                        {result.stars < 3 && (
                            <button
                                type="button"
                                onClick={restart}
                                className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-brand/40 text-brand dark:text-brand-light text-sm hover:border-brand focus-visible:ring-brand-light"
                            >
                                Ещё раз ↺
                            </button>
                        )}
                        {hasNextLevel && (
                            <button
                                type="button"
                                onClick={() => onNextLevel?.()}
                                className="btn-3d h-11 px-5 bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                            >
                                Следующий уровень →
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onExit?.(true)}
                            className="btn-3d h-11 px-5 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 focus-visible:ring-gray-300"
                        >
                            К уровням
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default EigenFateGame;
