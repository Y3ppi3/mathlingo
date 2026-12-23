// src/context/authSignal.ts
//
// Сигналы «сессия могла измениться» — без каких-либо данных пользователя.
// По сигналу AuthProvider просто перечитывает GET /api/me; сам профиль
// никогда не пишется в storage и не передаётся между вкладками.
//
//  - Между вкладками: BroadcastChannel. Вход/выход в одной вкладке — другие
//    перечитывают сессию (иначе они продолжали бы показывать профиль
//    прежнего аккаунта, работая уже с кукой нового).
//  - Внутри вкладки: 401 от любого API-запроса (сессия истекла/отозвана
//    посреди работы) — AuthProvider проверяет сессию и переходит в «гостя».

const CHANNEL_NAME = 'mathlingo-auth';
const SESSION_EXPIRED_EVENT = 'mathlingo:session-expired';

let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
    if (typeof BroadcastChannel === 'undefined') return null;
    if (!channel) channel = new BroadcastChannel(CHANNEL_NAME);
    return channel;
}

/** Сообщить другим вкладкам, что сессия изменилась (вход/выход). */
export function broadcastAuthChanged(): void {
    try {
        getChannel()?.postMessage('changed');
    } catch {
        // Канал недоступен — другие вкладки узнают при перезагрузке.
    }
}

/** Подписка на сигнал из других вкладок. Возвращает отписку. */
export function onAuthChangedElsewhere(cb: () => void): () => void {
    if (typeof BroadcastChannel === 'undefined') return () => {};
    // Отдельный экземпляр: BroadcastChannel не доставляет сообщение объекту,
    // который его отправил, но доставляет другим объектам в той же вкладке.
    // Поэтому слушаем через общий канал, а отправляем через него же.
    const ch = getChannel()!;
    const handler = () => cb();
    ch.addEventListener('message', handler);
    return () => ch.removeEventListener('message', handler);
}

/** API получил 401 — сессия в этой вкладке, вероятно, истекла. */
export function notifySessionExpired(): void {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
}

export function onSessionExpired(cb: () => void): () => void {
    window.addEventListener(SESSION_EXPIRED_EVENT, cb);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, cb);
}
