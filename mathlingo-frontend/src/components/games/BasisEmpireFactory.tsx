// src/components/games/BasisEmpireFactory.tsx
//
// Завод — фоновая часть «Империи базисов»: цепочка цехов производит монеты,
// склад их копит, монеты открывают новые цеха, цеха открывают новые заказы.
//
// Здесь та же механика, что и в заказе, но без цели: можно свободно
// переставлять цеха и смотреть, как меняется доход. Это намеренно — прежде
// чем требовать от игрока попасть в конкретный вектор, надо дать ему место,
// где перестановка ничем не грозит.
//
// Компонент только рисует и зовёт колбэки: состояние и сеть — на странице.
import { chainOutputNumbers, ratePerSecond, secondsUntilFull } from '../../games/basisEmpire/economy';
import { capacityOf, canUnlock, MAX_FACTORY_CHAIN, type EmpireSave } from '../../games/basisEmpire/save';
import { RESOURCES, WORKSHOPS, workshopById } from '../../games/basisEmpire/workshops';
import { ORDERS } from '../../games/basisEmpire/levels';
import type { GameProgress } from '../../api/studentApi';

interface BasisEmpireFactoryProps {
    save: EmpireSave;
    progress: Record<string, GameProgress>;
    /** Сколько накопилось, пока игрока не было. null — заходов не было. */
    offlineGain: number | null;
    onDismissOfflineGain: () => void;
    onCollect: () => void;
    onUnlock: (workshopId: string) => void;
    onSetChain: (chain: string[]) => void;
    onStartOrder: (index: number) => void;
}

const TONE_TEXT: Record<string, string> = {
    bee: 'text-bee',
    macaw: 'text-macaw',
    brand: 'text-brand',
};

const starRow = (stars: number) => `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

/** «2 мин», «1 ч 5 мин» — для оценки, когда склад наполнится. */
const humanDuration = (seconds: number): string => {
    if (!Number.isFinite(seconds)) return 'никогда';
    if (seconds < 60) return `${Math.ceil(seconds)} сек`;
    const minutes = Math.ceil(seconds / 60);
    if (minutes < 60) return `${minutes} мин`;
    const hours = Math.floor(minutes / 60);
    return `${hours} ч ${minutes % 60} мин`;
};

const BasisEmpireFactory = ({
    save, progress, offlineGain, onDismissOfflineGain,
    onCollect, onUnlock, onSetChain, onStartOrder,
}: BasisEmpireFactoryProps) => {
    const capacity = capacityOf(save);
    const rate = ratePerSecond(save.chain);
    const output = chainOutputNumbers(save.chain);
    const stored = Math.floor(save.stored);
    const fillPercent = Math.min(100, (save.stored / capacity) * 100);
    const full = save.stored >= capacity;

    const idle = WORKSHOPS.filter((w) => save.unlocked.includes(w.id) && !save.chain.includes(w.id));
    const locked = WORKSHOPS.filter((w) => !save.unlocked.includes(w.id));

    const move = (from: number, to: number) => {
        if (to < 0 || to >= save.chain.length) return;
        const chain = [...save.chain];
        [chain[from], chain[to]] = [chain[to], chain[from]];
        onSetChain(chain);
    };

    return (
        <div className="space-y-5">
            {/* — Возвращение: что накопилось без игрока — */}
            {offlineGain !== null && offlineGain > 0 && (
                <div className="card-soft animate-pop-in border-2 border-feather bg-feather/5 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <div className="text-lg font-extrabold text-gray-900 dark:text-white">
                                Завод работал без вас
                            </div>
                            <p className="text-sm text-gray-600 dark:text-gray-300">
                                На складе прибавилось {Math.floor(offlineGain)} монет.
                                {full && ' Склад полон — дальше он не копит.'}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={onDismissOfflineGain}
                            className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white text-sm focus-visible:ring-feather-light"
                        >
                            Отлично
                        </button>
                    </div>
                </div>
            )}

            {/* — Шапка: монеты, доход, склад — */}
            <div className="card-soft p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">Завод</div>
                        <div className="mt-0.5 text-2xl font-extrabold tabular-nums text-gray-900 dark:text-white">
                            {save.coins} <span className="text-base text-bee">монет</span>
                        </div>
                    </div>
                    <div>
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">ВЫХОД КОНВЕЙЕРА</div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                            {output.map((value, i) => (
                                <span key={RESOURCES[i].name} className="flex items-center gap-1 text-sm font-extrabold">
                                    <span className={TONE_TEXT[RESOURCES[i].tone]}>{RESOURCES[i].icon}</span>
                                    <span className="text-gray-700 dark:text-gray-200">{value}</span>
                                </span>
                            ))}
                        </div>
                    </div>
                    <div className="text-right">
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">ДОХОД</div>
                        <div className="mt-1 text-lg font-extrabold tabular-nums text-feather-shade dark:text-feather">
                            {rate.toFixed(1)}<span className="text-xs font-bold text-gray-400">/сек</span>
                        </div>
                    </div>
                </div>

                <div className="mt-4">
                    <div className="flex items-baseline justify-between">
                        <span className="text-xs font-bold text-gray-500 dark:text-gray-400">СКЛАД</span>
                        <span className="text-xs font-bold tabular-nums text-gray-500 dark:text-gray-400">
                            {stored} / {capacity}
                            {!full && ` · полон через ${humanDuration(secondsUntilFull(save.stored, rate, capacity))}`}
                        </span>
                    </div>
                    <div className="mt-1.5 h-3 overflow-hidden rounded-full border-2 border-gray-200 bg-gray-100 dark:border-gray-600 dark:bg-gray-700">
                        <div
                            className={`h-full transition-[width] duration-500 ${full ? 'bg-fox' : 'bg-macaw'}`}
                            style={{ width: `${fillPercent}%` }}
                        />
                    </div>
                    <button
                        type="button"
                        disabled={stored <= 0}
                        onClick={onCollect}
                        className={`btn-3d mt-3 w-full text-sm ${
                            stored > 0
                                ? 'bg-bee hover:brightness-105 border-bee-shade text-white focus-visible:ring-bee'
                                : 'bg-gray-100 dark:bg-gray-700 border-gray-200 dark:border-gray-600 text-gray-400 dark:text-gray-500 cursor-default'
                        }`}
                    >
                        {stored > 0 ? `Разгрузить склад · +${stored}` : 'Склад пуст'}
                    </button>
                </div>
            </div>

            {/* — Конвейер завода — */}
            <div className="card-soft p-5">
                <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Конвейер завода
                    </span>
                    <span className="text-xs font-bold text-gray-400 dark:text-gray-500">
                        {save.chain.length} / {MAX_FACTORY_CHAIN}
                    </span>
                </div>
                <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                    Здесь можно переставлять свободно: порядок меняет доход, но ничего не ломает.
                </p>

                <div className="mt-3 flex flex-wrap items-stretch gap-2">
                    <div className="flex items-center rounded-xl bg-gray-100 px-3 text-xs font-bold text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                        сырьё
                    </div>
                    {save.chain.map((id, index) => {
                        const workshop = workshopById(id);
                        return (
                            <div key={id} className="rounded-2xl border-2 border-feather bg-feather/10 px-3 py-2">
                                <div className="flex items-center gap-2">
                                    <span className="text-lg">{workshop.icon}</span>
                                    <span className="text-sm font-extrabold text-gray-900 dark:text-white">
                                        {workshop.name}
                                    </span>
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400">{workshop.effect}</div>
                                <div className="mt-1 flex items-center gap-2 text-[11px] font-bold">
                                    <button
                                        type="button"
                                        disabled={index === 0}
                                        onClick={() => move(index, index - 1)}
                                        className="text-gray-400 transition-colors hover:text-brand disabled:opacity-30 disabled:hover:text-gray-400"
                                        aria-label="Сдвинуть влево"
                                    >
                                        ◀
                                    </button>
                                    <button
                                        type="button"
                                        disabled={index === save.chain.length - 1}
                                        onClick={() => move(index, index + 1)}
                                        className="text-gray-400 transition-colors hover:text-brand disabled:opacity-30 disabled:hover:text-gray-400"
                                        aria-label="Сдвинуть вправо"
                                    >
                                        ▶
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => onSetChain(save.chain.filter((x) => x !== id))}
                                        className="ml-auto text-gray-400 transition-colors hover:text-cardinal"
                                    >
                                        снять
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                    <div className="flex items-center rounded-xl bg-gray-100 px-3 text-xs font-bold text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                        доход
                    </div>
                </div>

                {idle.length > 0 && (
                    <div className="mt-4">
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400">СВОБОДНЫЕ ЦЕХА</div>
                        <div className="mt-2 flex flex-wrap gap-2">
                            {idle.map((workshop) => (
                                <button
                                    key={workshop.id}
                                    type="button"
                                    disabled={save.chain.length >= MAX_FACTORY_CHAIN}
                                    onClick={() => onSetChain([...save.chain, workshop.id])}
                                    className="rounded-xl border-2 border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 transition-colors hover:border-brand hover:bg-brand/5 disabled:cursor-default disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
                                >
                                    {workshop.icon} {workshop.name}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* — Заказы — */}
            <div className="card-soft p-5">
                <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    Заказы
                </div>
                <ul className="mt-3 space-y-3">
                    {ORDERS.map((order, index) => {
                        const missing = order.spec.workshopIds.filter((id) => !save.unlocked.includes(id));
                        const best = progress[order.spec.id];
                        const completed = save.completedOrders.includes(order.spec.id);
                        return (
                            <li key={order.spec.id}>
                                <button
                                    type="button"
                                    disabled={missing.length > 0}
                                    onClick={() => onStartOrder(index)}
                                    className={`w-full p-4 text-left ${
                                        missing.length > 0
                                            ? 'rounded-2xl border-2 border-gray-200 bg-gray-100 opacity-70 cursor-default dark:border-gray-700 dark:bg-gray-800'
                                            : 'card-interactive'
                                    }`}
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                            <div className="font-extrabold text-gray-900 dark:text-white">
                                                {order.spec.title}
                                                {completed && (
                                                    <span className="ml-2 text-xs font-bold text-feather-shade dark:text-feather">
                                                        сдан
                                                    </span>
                                                )}
                                            </div>
                                            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold tabular-nums text-gray-400 dark:text-gray-500">
                                                <span>{order.spec.slots} места · награда {order.spec.reward}</span>
                                                {order.targetNumbers.map((value, i) => (
                                                    <span key={RESOURCES[i].name}>
                                                        {RESOURCES[i].icon} {value}
                                                    </span>
                                                ))}
                                            </div>
                                            {missing.length > 0 && (
                                                <div className="mt-1 text-xs font-bold text-fox">
                                                    🔒 нужен цех: {missing.map((id) => workshopById(id).name).join(', ')}
                                                </div>
                                            )}
                                        </div>
                                        <div className="shrink-0 text-sm font-bold text-bee">
                                            {best && best.best_stars > 0 ? (
                                                starRow(best.best_stars)
                                            ) : (
                                                <span className="text-gray-300 dark:text-gray-600">☆☆☆</span>
                                            )}
                                        </div>
                                    </div>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </div>

            {/* — Магазин цехов — */}
            {locked.length > 0 && (
                <div className="card-soft p-5">
                    <div className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Новые цеха
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {locked.map((workshop) => {
                            const affordable = canUnlock(save, workshop.id);
                            return (
                                <button
                                    key={workshop.id}
                                    type="button"
                                    disabled={!affordable}
                                    onClick={() => onUnlock(workshop.id)}
                                    className={`rounded-2xl border-2 p-3 text-left transition-all ${
                                        affordable
                                            ? 'border-gray-200 bg-white hover:border-brand hover:bg-brand/5 dark:border-gray-600 dark:bg-gray-800'
                                            : 'border-gray-200 bg-gray-100 opacity-60 cursor-default dark:border-gray-700 dark:bg-gray-800'
                                    }`}
                                >
                                    <div className="flex items-center gap-2">
                                        <span className="text-lg">{workshop.icon}</span>
                                        <span className="font-bold text-gray-900 dark:text-white">{workshop.name}</span>
                                        <span className={`ml-auto text-xs font-extrabold tabular-nums ${
                                            affordable ? 'text-bee' : 'text-gray-400 dark:text-gray-500'
                                        }`}>
                                            {workshop.cost}
                                        </span>
                                    </div>
                                    <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">{workshop.effect}</div>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
};

export default BasisEmpireFactory;
