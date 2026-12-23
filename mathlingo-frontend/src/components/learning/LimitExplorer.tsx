// src/components/learning/LimitExplorer.tsx
//
// Ученик сам подходит к точке x = 1 слева и справа и сравнивает две функции:
// с выколотой точкой и со скачком. График рисуется только из тех точек, что он
// открыл; целиком — после вывода.
import { useState } from 'react';
import {
    APPROACH_POINT, APPROACH_STEPS, approachX, formatNumber, LIMIT_CASES, STEPS_TO_CONCLUDE,
    reveal, type LimitCase, type Side,
} from '../../games/explorers';
import ExplorerFrame, { type ExplorerProps } from './ExplorerFrame';

const W = 300;
const H = 200;
const X = [-0.25, 2.25] as const;
const Y = [-0.5, 4.5] as const;
const px = (x: number) => ((x - X[0]) / (X[1] - X[0])) * W;
const py = (y: number) => H - ((y - Y[0]) / (Y[1] - Y[0])) * H;

const SIDES: { side: Side; button: string; label: string }[] = [
    { side: 'left', button: '← Ближе слева', label: 'слева' },
    { side: 'right', button: 'Ближе справа →', label: 'справа' },
];

type Steps = Record<LimitCase['id'], Record<Side, number>>;
const none = (): Steps => ({ removable: { left: 0, right: 0 }, jump: { left: 0, right: 0 } });
const concluded = (steps: Record<Side, number>) => steps.left >= STEPS_TO_CONCLUDE && steps.right >= STEPS_TO_CONCLUDE;

const Graph = ({ item, steps }: { item: LimitCase; steps: Record<Side, number> }) => {
    const full = concluded(steps);
    const branch = (from: number, to: number, side: Side) => (
        <line x1={px(from)} y1={py(side === 'left' ? item.f(from) : item.limits.right + (from - APPROACH_POINT))}
            x2={px(to)} y2={py(side === 'right' ? item.f(to) : item.limits.left + (to - APPROACH_POINT))}
            strokeWidth={1.5} className="stroke-gray-400 dark:stroke-gray-500" />
    );
    return (
        <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto w-full max-w-[22rem]" role="img" data-testid="limit-graph"
            aria-label={`График: открыто точек слева ${steps.left}, справа ${steps.right}`}>
            <line x1={0} y1={py(0)} x2={W} y2={py(0)} className="stroke-gray-300 dark:stroke-gray-700" />
            <line x1={px(0)} y1={0} x2={px(0)} y2={H} className="stroke-gray-300 dark:stroke-gray-700" />
            <line x1={px(1)} y1={0} x2={px(1)} y2={H} strokeDasharray="4 4" className="stroke-brand/60" />
            {[1, 2, 3, 4].map((y) => (
                <text key={y} x={px(0) - 4} y={py(y) + 4} textAnchor="end" fontSize={11} className="fill-gray-500 dark:fill-gray-400">{y}</text>
            ))}
            <text x={px(1) + 4} y={py(0) - 4} fontSize={11} className="fill-gray-500 dark:fill-gray-400">x = 1</text>
            {full && (
                <>
                    {branch(X[0], APPROACH_POINT, 'left')}
                    {branch(APPROACH_POINT, X[1], 'right')}
                    {/* Выколотые концы — полые; значение в точке, если есть, — закрашенное. */}
                    {(['left', 'right'] as const).map((side) => (
                        <circle key={side} cx={px(1)} cy={py(item.limits[side])} r={5} strokeWidth={2}
                            className={item.atPoint === item.limits[side]
                                ? 'fill-gray-700 stroke-gray-700 dark:fill-gray-200 dark:stroke-gray-200'
                                : 'fill-white stroke-gray-600 dark:fill-gray-900 dark:stroke-gray-300'} />
                    ))}
                </>
            )}
            {/* Слева — кружки, справа — квадраты: различаются не только цветом. */}
            {Array.from({ length: steps.left }, (_, k) => {
                const x = approachX('left', k);
                return <circle key={k} cx={px(x)} cy={py(item.f(x))} r={4} className="fill-brand" />;
            })}
            {Array.from({ length: steps.right }, (_, k) => {
                const x = approachX('right', k);
                return <rect key={k} x={px(x) - 4} y={py(item.f(x)) - 4} width={8} height={8} className="fill-fox" />;
            })}
        </svg>
    );
};

/** Обе функции рядом: чем устранимый разрыв отличается от скачка. */
const Comparison = () => {
    const [a, b] = LIMIT_CASES;
    const value = (v: number | null) => (v === null ? 'не определено' : formatNumber(v));
    const limit = (c: LimitCase) => (c.limits.left === c.limits.right ? formatNumber(c.limits.left) : 'нет');
    const rows: [string, string, string][] = [
        ['Слева', formatNumber(a.limits.left), formatNumber(b.limits.left)],
        ['Справа', formatNumber(a.limits.right), formatNumber(b.limits.right)],
        ['Предел в точке', limit(a), limit(b)],
        ['Значение при x = 1', value(a.atPoint), value(b.atPoint)],
        ['Разрыв', 'устранимый', 'скачок'],
    ];
    return (
        <table ref={reveal} data-testid="limit-comparison" className="mt-3 w-full text-sm">
            <caption className="text-left font-bold">Сравнение</caption>
            <thead>
                <tr className="text-left"><td /><th scope="col">{a.tab}</th><th scope="col">{b.tab}</th></tr>
            </thead>
            <tbody>
                {rows.map(([name, left, right]) => (
                    <tr key={name} className="border-t border-gray-200 dark:border-gray-700">
                        <th scope="row" className="py-1 pr-2 text-left font-normal text-gray-600 dark:text-gray-300">{name}</th>
                        <td>{left}</td>
                        <td>{right}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
};

const LimitExplorer = (frame: ExplorerProps) => {
    const [active, setActive] = useState<LimitCase['id']>('removable');
    const [steps, setSteps] = useState<Steps>(none);
    const item = LIMIT_CASES.find((c) => c.id === active)!;
    const mine = steps[active];
    const both = concluded(steps.removable) && concluded(steps.jump);

    return (
        <ExplorerFrame title="Подойдите к точке x = 1" done={both} {...frame}>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                Нажимайте по {STEPS_TO_CONCLUDE} раза с каждой стороны — для обеих функций.
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
                {LIMIT_CASES.map((c) => (
                    <button key={c.id} type="button" aria-pressed={c.id === active} onClick={() => setActive(c.id)}
                        className={`min-h-11 rounded-2xl border-2 text-sm font-bold ${c.id === active
                            ? 'border-brand bg-brand/10 text-gray-900 dark:text-white'
                            : 'border-gray-200 dark:border-gray-700'}`}>
                        {c.tab}{concluded(steps[c.id]) ? ' ✓' : ''}
                    </button>
                ))}
            </div>
            <p className="mt-2 text-center font-mono text-sm">{item.formula}</p>
            <Graph item={item} steps={mine} />
            <div className="grid grid-cols-2 gap-2">
                {SIDES.map(({ side, button, label }) => {
                    const x = mine[side] ? approachX(side, mine[side] - 1) : null;
                    return (
                        <div key={side}>
                            <button type="button" data-testid={`approach-${side}`} disabled={mine[side] >= APPROACH_STEPS}
                                onClick={() => setSteps((s) => ({ ...s, [active]: { ...s[active], [side]: s[active][side] + 1 } }))}
                                className="btn-3d min-h-11 w-full px-2 text-sm bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 disabled:opacity-40">
                                {button}
                            </button>
                            <p className="mt-1 text-center text-xs tabular-nums" data-testid={`value-${side}`} aria-live="polite">
                                {x === null ? `${label}: —` : <>x = {formatNumber(x, 6)}<br />значение {formatNumber(item.f(x), 6)}</>}
                            </p>
                        </div>
                    );
                })}
            </div>
            {concluded(mine) && (
                <p ref={reveal} role="status" data-testid={`limit-conclusion-${active}`} className="mt-2 rounded-2xl border-2 border-brand/30 bg-brand/5 p-3 text-sm">
                    {active === 'removable'
                        ? 'Слева и справа значения подходят к 2, хотя в самой точке функции нет. Предел равен 2 — разрыв устранимый: достаточно доопределить f(1) = 2. Строго: при x ≠ 1 дробь равна x + 1.'
                        : 'Слева значения подходят к 1, справа — к 3. Числа разные, поэтому предела в точке нет, хотя g(1) = 3 определено. Это скачок: одним значением в точке его не убрать.'}
                </p>
            )}
            {both && <Comparison />}
        </ExplorerFrame>
    );
};

export default LimitExplorer;
