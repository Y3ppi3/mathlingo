// src/api/previewAdapter.ts
//
// Адаптер axios для предпросмотра игры администратором (learningContext.ts).
// Игра в предпросмотре — тот же компонент, что у ученика, но её запросы
// обслуживаются здесь:
//   * запись (прогресс, телеметрия, сохранения, попытки) — не уходит в сеть,
//     отвечаем так, как ответил бы сервер, ничего не сохраняя;
//   * чтение прогресса и сохранений — «как у нового ученика» (пусто);
//   * каталог и конфиг сценария — из админских эндпоинтов (GET, сессия
//     администратора), чтобы предпросмотр показывал ровно то, что получит ученик.
// Всё прочее отклоняется: игра в предпросмотре не должна трогать чужие данные.
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { API_BASE } from '../config/apiBase';

const respond = (config: InternalAxiosRequestConfig, data: unknown, status = 200): AxiosResponse => ({
    data, status, statusText: 'OK', headers: {}, config, request: { preview: true },
});

const body = (config: InternalAxiosRequestConfig): Record<string, unknown> => {
    if (!config.data) return {};
    try {
        return typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    } catch {
        return {};
    }
};

const adminGet = async (path: string) => {
    const r = await fetch(`${API_BASE}${path}`, { credentials: 'include' });
    if (!r.ok) throw Object.assign(new Error(`preview ${path}: ${r.status}`), { response: { status: r.status, data: await r.json().catch(() => null) } });
    return r.json();
};

export const previewAdapter: AxiosAdapter = async (config) => {
    const method = (config.method ?? 'get').toLowerCase();
    const url = config.url ?? '';
    const now = new Date().toISOString();

    if (method === 'post' && url === '/api/games/progress') {
        const b = body(config);
        return respond(config, { game_id: b.game_id, level_id: b.level_id, best_stars: b.stars, best_metric: b.metric ?? null, completed_at: now, assignment: null });
    }
    if (method === 'post' && url === '/api/games/events') {
        const b = body(config);
        return respond(config, { session_id: 0, accepted: Array.isArray(b.events) ? b.events.length : 0 });
    }
    if (method === 'get' && url === '/api/games/progress') return respond(config, []);
    const state = url.match(/^\/api\/games\/state\/([\w-]+)$/);
    if (state && method === 'get') return respond(config, { game_id: state[1], state: null, updated_at: null, server_time: now });
    if (state && method === 'put') return respond(config, { game_id: state[1], state: body(config).state, updated_at: now, server_time: now });
    if (method === 'post' && /^\/gamification\/game-scenarios\/\d+\/submit-attempt$/.test(url)) {
        const b = body(config);
        const max = Number(b.max_score) || 0;
        return respond(config, { is_correct: max > 0 && Number(b.score) / max >= 0.5, assignment: null });
    }
    if (method === 'get' && url === '/api/games/catalog') {
        const games = await adminGet('/admin/learning/games');
        return respond(config, { entries: games });
    }
    const active = url.match(/^\/gamification\/game-scenarios\/active\/(\w+)$/);
    if (method === 'get' && active) {
        const mode = (config.params as { mode?: string } | undefined)?.mode;
        try {
            const data = await adminGet(`/admin/game-scenarios/preview-active/${active[1]}${mode ? `?mode=${encodeURIComponent(mode)}` : ''}`);
            return respond(config, data);
        } catch (e) {
            return Promise.reject(Object.assign(new Error('preview scenario'), { config, isAxiosError: true, response: (e as { response?: unknown }).response }));
        }
    }
    if (method === 'get' && url === '/api/games/leaderboard') return respond(config, { entries: [], me: null });
    return Promise.reject(Object.assign(new Error(`Запрос недоступен в предпросмотре: ${method.toUpperCase()} ${url}`), { config, isAxiosError: true }));
};
