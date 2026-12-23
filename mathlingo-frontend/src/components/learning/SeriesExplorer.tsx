// src/components/learning/SeriesExplorer.tsx
//
// Два ряда с убывающими членами открываются по одному члену: у одного сумма
// продолжает расти, у другого подходит к числу. Наблюдение не выдаётся за
// доказательство — рядом показано само обоснование.
import { useState } from 'react';
import { formatNumber, LAST_SUMS, MAX_TERMS, partialSum, SERIES_CASES, SUM_SCALE, TERMS_TO_CONCLUDE, reveal } from '../../games/explorers';
import ExplorerFrame, { type ExplorerProps } from './ExplorerFrame';

const BAR = { A: 'bg-brand', B: 'bg-fox' } as const;

const SeriesExplorer = (frame: ExplorerProps) => {
    const [count, setCount] = useState(0);
    const sums = SERIES_CASES.map((s) => partialSum(s, count));
    const add = (n: number) => setCount((c) => Math.min(MAX_TERMS, c + n));
    const enough = count >= TERMS_TO_CONCLUDE;

    return (
        <ExplorerFrame title="Сравните две суммы" done={enough} {...frame}>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                Открывайте члены по одному и следите, что происходит с суммой. Открыто:{' '}
                <b data-testid="series-count">{count}</b>
            </p>
            {SERIES_CASES.map((series, i) => (
                <div key={series.id} className="mt-3" data-testid={`series-${series.id}`}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="font-mono">{series.id}: {series.formula}</span>
                        <span className="tabular-nums">S = <b data-testid={`sum-${series.id}`}>{formatNumber(sums[i])}</b></span>
                    </div>
                    <div className="mt-1 h-4 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                        <div className={`h-full rounded-full transition-[width] ${BAR[series.id]}`} style={{ width: `${(sums[i] / SUM_SCALE) * 100}%` }} />
                    </div>
                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                        {count ? `последний член: ${formatNumber(series.term(count), 6)}` : 'членов пока нет'}
                    </p>
                </div>
            ))}
            {/* Шкала не меняется, поэтому столбики могут только расти. */}
            <p className="mt-1 flex justify-between text-xs text-gray-500 dark:text-gray-400" aria-hidden="true">
                <span>0</span><span>шкала сумм</span><span>{SUM_SCALE}</span>
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
                {[1, 10, 100].map((n) => (
                    // Первые члены открываются только по одному: пачками — после вывода.
                    <button key={n} type="button" data-testid={`add-${n}`} disabled={count >= MAX_TERMS || (n > 1 && !enough)} onClick={() => add(n)}
                        className="btn-3d min-h-11 px-2 text-sm bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 disabled:opacity-40">
                        {n === 1 ? '+1 член' : `+${n}`}
                    </button>
                ))}
            </div>
            {count > 0 && (
                <table className="mt-3 w-full text-sm tabular-nums" data-testid="series-table">
                    <caption className="text-left text-xs text-gray-500 dark:text-gray-400">Последние частичные суммы</caption>
                    <thead>
                        <tr className="text-left"><th scope="col">N</th><th scope="col">S(N) ряда A</th><th scope="col">S(N) ряда B</th></tr>
                    </thead>
                    <tbody>
                        {Array.from({ length: Math.min(count, LAST_SUMS) }, (_, k) => count - Math.min(count, LAST_SUMS) + 1 + k).map((n) => (
                            <tr key={n} className="border-t border-gray-200 dark:border-gray-700">
                                <td>{n}</td>
                                {SERIES_CASES.map((series) => <td key={series.id}>{formatNumber(partialSum(series, n))}</td>)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {enough && (
                <div ref={reveal} role="status" data-testid="series-conclusion" className="mt-3 rounded-2xl border-2 border-brand/30 bg-brand/5 p-3 text-sm space-y-2">
                    <p>Члены обоих рядов стремятся к нулю, но ведут себя суммы по-разному. Конечное число членов это только подсказывает — доказывает вот что:</p>
                    <p><b>A расходится:</b> 1/3 + 1/4 больше 1/2, и 1/5 + … + 1/8 больше 1/2 — таких групп бесконечно много.</p>
                    <p><b>B сходится:</b> член равен 1/(n + 1) − 1/(n + 2), соседние дроби сокращаются, и Sₙ = 1/2 − 1/(n + 2) → 1/2.</p>
                </div>
            )}
        </ExplorerFrame>
    );
};

export default SeriesExplorer;
