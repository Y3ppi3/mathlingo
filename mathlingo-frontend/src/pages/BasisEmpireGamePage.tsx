// src/pages/BasisEmpireGamePage.tsx
//
// Обвязка «Империи базисов»: состояние завода, прогресс по заказам и
// телеметрия. Игровой цикл — в BasisEmpireFactory и BasisEmpireGame, здесь
// только сеть и время.
//
// Единственная обвязка, НЕ переведённая на hooks/useGameLevels, и намеренно:
// у остальных девятнадцати игр вся жизнь укладывается в уровень, а здесь завод
// живёт и вне заказа — события склада и цехов уходят, когда активного уровня
// нет вовсе, а идентификатор заказа лежит в order.spec.id, а не в level_id.
// Подгонять общий хук под одного потребителя дороже, чем оставить эту обвязку
// своей.
//
// ВРЕМЯ. Сколько накопилось на складе, пока игрока не было, считается как
// server_time − updated_at, оба значения приходят из одного ответа сервера.
// Часы устройства в этом расчёте не участвуют вообще: перевод их вперёд не
// добавит ни монеты. Верхняя граница всё равно есть — вместимость склада
// (см. economy.ts).
//
// СОХРАНЕНИЕ. Состояние тикает каждую секунду, поэтому писать его на сервер
// на каждое изменение нельзя — PUT идёт с задержкой после последнего
// действия и по таймеру, а также при уходе со страницы.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BasisEmpireFactory from '../components/games/BasisEmpireFactory';
import BasisEmpireGame, { type OrderRunResult } from '../components/games/BasisEmpireGame';
import { accrue, ratePerSecond } from '../games/basisEmpire/economy';
import { ORDERS } from '../games/basisEmpire/levels';
import {
    capacityOf, collectWarehouse, completeOrder, initialSave, sanitizeSave, setFactoryChain,
    unlockWorkshop, type EmpireSave,
} from '../games/basisEmpire/save';
import { workshopById } from '../games/basisEmpire/workshops';
import {
    getGameProgress, getGameState, putGameState, upsertGameProgress,
    type GameProgress,
} from '../api/studentApi';
import { useGameTelemetry } from '../hooks/useGameTelemetry';
import { goToCatalog } from '../utils/catalogReturn';

const GAME_ID = 'basis_empire' as const;

/** Задержка записи на сервер после последнего действия. */
const SAVE_DEBOUNCE_MS = 1500;
/** Периодическое сохранение — чтобы натикавший склад не терялся при закрытии вкладки. */
const SAVE_INTERVAL_MS = 30_000;

const now = () => new Date().toISOString();

const BasisEmpireGamePage = () => {
    const navigate = useNavigate();

    const [save, setSave] = useState<EmpireSave>(() => initialSave());
    const [loaded, setLoaded] = useState(false);
    const [offlineGain, setOfflineGain] = useState<number | null>(null);
    const [progress, setProgress] = useState<Record<string, GameProgress>>({});
    const [activeIndex, setActiveIndex] = useState<number | null>(null);

    // Актуальное состояние для таймеров и обработчика ухода со страницы:
    // они замыкаются один раз, а save меняется каждую секунду.
    const saveRef = useRef(save);
    const saveTimerRef = useRef<number | undefined>(undefined);
    const dirtyRef = useRef(false);

    useEffect(() => { saveRef.current = save; }, [save]);

    const persistNow = useCallback(async () => {
        if (!dirtyRef.current) return;
        dirtyRef.current = false;
        try {
            await putGameState(GAME_ID, saveRef.current);
        } catch {
            // Не сохранилось — состояние останется в памяти до следующей
            // попытки; ронять игру из-за этого нельзя.
            dirtyRef.current = true;
        }
    }, []);

    /** Пометить состояние изменённым и запланировать запись. */
    const markDirty = useCallback(() => {
        dirtyRef.current = true;
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = window.setTimeout(() => { persistNow(); }, SAVE_DEBOUNCE_MS);
    }, [persistNow]);

    /**
     * Изменение состояния. saveRef обновляется СИНХРОННО, а не эффектом после
     * рендера: сразу за изменением может идти persistNow (например, после
     * сдачи заказа), и он обязан записать уже новое состояние, иначе награда
     * уедет на сервер только со следующим автосохранением — а до него игрок
     * успевает закрыть вкладку.
     */
    const update = useCallback((next: (prev: EmpireSave) => EmpireSave) => {
        const value = next(saveRef.current);
        if (value === saveRef.current) return;
        saveRef.current = value;
        setSave(value);
        markDirty();
    }, [markDirty]);

    // — Загрузка: состояние + прогресс, и сразу начисление за оффлайн —
    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            let restored = initialSave();
            let gain = 0;
            try {
                const remote = await getGameState<EmpireSave>(GAME_ID);
                if (remote.state !== null) {
                    const base = sanitizeSave(remote.state);
                    const elapsed = remote.updated_at === null
                        ? 0
                        : (new Date(remote.server_time).getTime() - new Date(remote.updated_at).getTime()) / 1000;
                    const stored = accrue(base.stored, ratePerSecond(base.chain), elapsed, capacityOf(base));
                    gain = stored - base.stored;
                    restored = { ...base, stored };
                }
            } catch {
                // Нет сети или сохранения — начинаем новую игру, а не падаем.
            }

            try {
                const rows = await getGameProgress(GAME_ID);
                if (!cancelled) setProgress(Object.fromEntries(rows.map((p) => [p.level_id, p])));
            } catch {
                // Рекорды не критичны для игры.
            }

            if (cancelled) return;
            saveRef.current = restored;
            setSave(restored);
            setOfflineGain(gain > 1 ? gain : null);
            setLoaded(true);
        };

        load();
        return () => { cancelled = true; };
    }, []);

    // — Тик склада —
    useEffect(() => {
        if (!loaded) return undefined;
        const id = window.setInterval(() => {
            setSave((prev) => {
                const capacity = capacityOf(prev);
                if (prev.stored >= capacity) return prev;   // склад полон — нечего пересчитывать
                return { ...prev, stored: accrue(prev.stored, ratePerSecond(prev.chain), 1, capacity) };
            });
        }, 1000);
        return () => window.clearInterval(id);
    }, [loaded]);

    // — Периодическое сохранение натикавшего —
    useEffect(() => {
        if (!loaded) return undefined;
        const id = window.setInterval(() => {
            dirtyRef.current = true;
            persistNow();
        }, SAVE_INTERVAL_MS);
        return () => window.clearInterval(id);
    }, [loaded, persistNow]);

    // — Уход со страницы: дописать несохранённое —
    useEffect(() => {
        return () => {
            window.clearTimeout(saveTimerRef.current);
            persistNow();
        };
    }, [persistNow]);

    // Телеметрия пакетами: частые события копятся, границы уровня уходят
    // сразу. Логика — в src/api/telemetryBuffer.ts.
    const { emit, resetSession } = useGameTelemetry(GAME_ID);

    // — Завод —

    const handleCollect = () => {
        const amount = Math.floor(saveRef.current.stored);
        update(collectWarehouse);
        emit([{ event_type: 'warehouse_collected', payload: { amount }, client_ts: now() }]);
    };

    const handleUnlock = (workshopId: string) => {
        update((prev) => unlockWorkshop(prev, workshopId));
        emit([{
            event_type: 'workshop_unlocked',
            payload: { workshop_id: workshopId, cost: workshopById(workshopId).cost },
            client_ts: now(),
        }]);
    };

    const handleSetChain = (chain: string[]) => {
        update((prev) => setFactoryChain(prev, chain));
        emit([{
            event_type: 'factory_chain_changed',
            payload: { chain, rate: ratePerSecond(chain) },
            client_ts: now(),
        }]);
    };

    // — Заказы —

    const startOrder = (index: number) => {
        const order = ORDERS[index];
        resetSession(); // новая сессия на каждый заход
        setActiveIndex(index);
        emit([{
            event_type: 'level_start',
            payload: { level_id: order.spec.id, slots: order.spec.slots, par: order.par },
            client_ts: now(),
        }]);
    };

    const activeOrder = activeIndex !== null ? ORDERS[activeIndex] : null;

    const handleMove = (kind: 'insert' | 'remove') => {
        if (!activeOrder) return;
        emit([{
            event_type: 'move_made',
            payload: { level_id: activeOrder.spec.id, kind },
            client_ts: now(),
        }]);
    };

    const handleComplete = async (result: OrderRunResult) => {
        // Телеметрию НЕ ждём: она best-effort, а рекорд — то, что игрок увидит.
        // Пока здесь стоял await, запрос прогресса вставал в очередь за ответом
        // телеметрии, и перезагрузка сразу после хода теряла рекорд целиком.
        emit(
            [{
                event_type: 'level_complete',
                payload: {
                    level_id: result.orderId,
                    stars: result.stars,
                    moves: result.moves,
                    par: result.par,
                    time_ms: result.timeMs,
                },
                client_ts: now(),
            }],
            true,
        );

        // Награда — один раз за заказ (повторный заход ради звёзд денег не
        // приносит, иначе перепройти лёгкий заказ было бы выгоднее, чем брать
        // новый).
        update((prev) => completeOrder(prev, result.orderId, result.reward));
        persistNow();

        try {
            // Метрика уровня — ходы: «меньше = лучше», как в остальных играх,
            // поэтому апсерт рекорда работает без изменений.
            const saved = await upsertGameProgress(GAME_ID, result.orderId, result.stars, result.moves);
            setProgress((prev) => ({ ...prev, [result.orderId]: saved }));
        } catch {
            /* прогресс не сохранился — рекорд просто не обновится */
        }
    };

    const handleRestart = () => {
        if (!activeOrder) return;
        emit([{ event_type: 'level_restart', payload: { level_id: activeOrder.spec.id }, client_ts: now() }]);
    };

    const handleExit = (finished: boolean) => {
        if (!finished && activeOrder) {
            emit([{ event_type: 'level_abandon', payload: { level_id: activeOrder.spec.id }, client_ts: now() }], true);
        }
        resetSession();
        setActiveIndex(null);
    };

    const handleNextOrder = () => {
        if (activeIndex === null) return;
        const next = activeIndex + 1;
        const unlocked = next < ORDERS.length
            && ORDERS[next].spec.workshopIds.every((id) => saveRef.current.unlocked.includes(id));
        if (unlocked) startOrder(next);
        else setActiveIndex(null);
    };

    return (
        <div className="min-h-screen bg-polar transition-colors dark:bg-gray-900">
            <div className="mx-auto mt-16 max-w-4xl px-4 py-10">
                {activeOrder ? (
                    <BasisEmpireGame
                        key={`${activeOrder.spec.id}-${activeIndex}`}
                        order={activeOrder}
                        bestStars={progress[activeOrder.spec.id]?.best_stars}
                        hasNextLevel={activeIndex !== null && activeIndex < ORDERS.length - 1}
                        onMove={handleMove}
                        onComplete={handleComplete}
                        onRestart={handleRestart}
                        onExit={handleExit}
                        onNextLevel={handleNextOrder}
                    />
                ) : (
                    <>
                        <button
                            type="button"
                            onClick={() => goToCatalog(navigate)}
                            className="text-sm font-bold text-gray-500 transition-colors hover:text-brand dark:text-gray-400"
                        >
                            ← Ко всем играм
                        </button>

                        <div className="card-soft mt-3 p-6">
                            <div className="brand-icon-badge mb-4">🏭</div>
                            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white">Империя базисов</h1>
                            <p className="mt-2 text-gray-600 dark:text-gray-300">
                                Сырьё идёт по конвейеру через цеха. Каждый цех — своё преобразование,
                                и от их порядка зависит, что окажется на выходе. Завод копит монеты
                                сам; заказы — там, где порядок надо угадать точно.
                            </p>
                        </div>

                        {loaded ? (
                            <div className="mt-5">
                                <BasisEmpireFactory
                                    save={save}
                                    progress={progress}
                                    offlineGain={offlineGain}
                                    onDismissOfflineGain={() => setOfflineGain(null)}
                                    onCollect={handleCollect}
                                    onUnlock={handleUnlock}
                                    onSetChain={handleSetChain}
                                    onStartOrder={startOrder}
                                />
                            </div>
                        ) : (
                            <div className="card-soft mt-5 p-6 text-sm text-gray-400 dark:text-gray-500">
                                Запускаем завод…
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
};

export default BasisEmpireGamePage;
