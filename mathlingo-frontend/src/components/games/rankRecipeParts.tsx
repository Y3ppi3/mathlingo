// src/components/games/rankRecipeParts.tsx
//
// Общая визуализация «Рецепта ранга»: полоски вкуса и шкала полноты (ранга).
// Используются и обычным уровнем, и пробным раундом — один вид, одни цвета.
import type { FlavorAxis } from '../../games/rankRecipe/flavors';

// Полные имена классов, а не `bg-${tone}`: Tailwind собирает CSS сканированием
// исходников и динамически склеенное имя в сборку не попадёт.
const TONE_BAR: Record<FlavorAxis['tone'], string> = {
    brand: 'bg-brand',
    feather: 'bg-feather',
    macaw: 'bg-macaw',
    bee: 'bg-bee',
};

/** Вкусовой профиль ингредиента: подпись оси + полоска, плюс числа по флагу. */
export const FlavorProfile = ({
    vector, axes, scale, showNumbers, compact = false,
}: { vector: number[]; axes: FlavorAxis[]; scale: number; showNumbers: boolean; compact?: boolean }) => (
    <div className={compact ? 'space-y-0.5' : 'space-y-1'}>
        {showNumbers && (
            <div className="font-mono text-xs font-bold text-gray-500 dark:text-gray-400 tabular-nums">
                ({vector.join(', ')})
            </div>
        )}
        {axes.map((axis, i) => (
            <div key={axis.key} className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-[11px] text-gray-400 dark:text-gray-500">{axis.label}</span>
                <span className="relative h-2 flex-1 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                    <span
                        className={`absolute inset-y-0 left-0 rounded-full ${TONE_BAR[axis.tone]}`}
                        style={{ width: `${(vector[i] / scale) * 100}%` }}
                    />
                </span>
            </div>
        ))}
    </div>
);

/** Шкала «Полнота вкуса»: ранг набора из размерности. */
export const RankMeter = ({ rank, dimension }: { rank: number; dimension: number }) => (
    <div className="min-w-[12rem] flex-1">
        <div className="flex items-baseline justify-between">
            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">ПОЛНОТА ВКУСА</span>
            <span className="text-sm font-extrabold text-gray-700 dark:text-gray-200">
                {rank} из {dimension}
            </span>
        </div>
        <div className="mt-1.5 flex gap-1.5">
            {Array.from({ length: dimension }, (_, i) => (
                <span
                    key={i}
                    className={`h-3 flex-1 rounded-full border-2 transition-colors ${
                        i < rank
                            ? 'bg-feather border-feather-shade'
                            : 'bg-gray-100 dark:bg-gray-700 border-gray-200 dark:border-gray-600'
                    }`}
                />
            ))}
        </div>
    </div>
);
