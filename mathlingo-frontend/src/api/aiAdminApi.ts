// src/api/aiAdminApi.ts
//
// Раздел «Искусственный интеллект» (/admin/ai/*, docs/AI_GATEWAY.md) и
// платформенные разделы (флаги, обратная связь, система).
// Секреты уходят только в теле POST/PATCH и нигде не сохраняются на клиенте:
// ни в состоянии приложения дольше формы, ни в localStorage/sessionStorage.
import { adminApi, unwrap } from './adminApi';

const data = unwrap;

export interface ProviderField {
    name: string; label: string; secret: boolean; required: boolean; help: string;
    choices: Record<string, string> | null;
}
export interface ProviderSpec {
    key: string; label: string; adapter: string; fixed_base_url: string | null;
    regions: Record<string, string> | null; custom_url: boolean; local: boolean; external: boolean;
    fields: ProviderField[];
    capabilities: Record<string, boolean>;
    docs_url: string; notes: string; test_only: boolean;
}
export interface Catalog {
    providers: ProviderSpec[];
    secrets: { configured: boolean; error: string | null; active_version: string | null; versions: string[] };
    local_mode: boolean; local_endpoints: string[]; custom_hosts: string[];
    purposes: Record<string, string>;
    assistant_modes: string[];
}
export interface SecretState { has_secret: boolean; hint: string | null; key_version: string | null }
export interface Connection {
    id: number; provider: string; provider_label: string; name: string; params: Record<string, string>;
    status: 'active' | 'disabled' | 'archived'; secrets: Record<string, SecretState>;
    external: boolean; local: boolean; test_only: boolean;
    last_test_at: string | null; last_test_ok: boolean | null; last_test_message: string | null;
}
export interface BreakerState { failures: number; open: boolean; retry_in_s: number }
export interface AiModel {
    id: number; connection_id: number; provider: string | null; connection_name: string | null;
    model_id: string; display_name: string; status: 'active' | 'disabled' | 'archived';
    capabilities: Record<string, boolean>; context_window: number | null; max_output_tokens: number | null;
    default_params: Record<string, unknown>; priority: number;
    input_price_per_mtok: string | null; output_price_per_mtok: string | null; currency: string | null;
    price_date: string | null; price_source: string | null; price_known: boolean; rpm_limit: number | null;
    notes: string | null; breaker: BreakerState;
}
export type ModelInput = Partial<Omit<AiModel, 'id' | 'provider' | 'connection_name' | 'price_known' | 'breaker'>> & { clear?: string[] };
export interface RouteStep { model: number; timeout_s?: number; max_tokens?: number }
export interface Route {
    purpose: string; label: string; enabled: boolean; chain: RouteStep[];
    allow_fallback: boolean; allow_external: boolean; max_cost_per_request: string | null; updated_at: string | null;
}
export interface Limits {
    global_daily_requests: number; global_monthly_requests: number;
    global_daily_cost: number | null; global_monthly_cost: number | null; currency: string;
    per_user_daily_requests: number; per_admin_daily_requests: number;
    per_purpose_daily_requests: Record<string, number>;
    max_input_chars: number; max_output_tokens: number; max_concurrency: number; playground_max_models: number;
}
export interface AssistantSettings { mode: 'deterministic' | 'hybrid' | 'ai' | 'off'; max_ai_hints_per_task: number }
export interface Resilience {
    max_retries: number; backoff_base_s: number; backoff_max_s: number; breaker_failures: number;
    breaker_cooldown_s: number; max_chain: number; total_deadline_s: number;
}
export interface Settings { limits: Limits; assistant: AssistantSettings; resilience: Resilience }
export interface Overview {
    secrets: Catalog['secrets'];
    connections: { total: number; active: number; failing: number };
    routes: Record<string, { enabled: boolean; steps: number }>;
    assistant: AssistantSettings;
    last_24h: { attempts: number; ok: number; errors: number; avg_latency_ms: number | null; test_attempts: number };
    open_breakers: number[];
}
export interface Hop { provider: string | null; model: string | null; status: string; error_kind: string | null; message: string | null }
export interface TestResult {
    ok: boolean; text?: string; provider?: string; model?: string; latency_ms?: number;
    input_tokens?: number | null; output_tokens?: number | null; cost?: string | null; currency?: string | null;
    is_test?: boolean; reason?: string; message?: string; hops?: Hop[];
}
export interface UsageRow {
    key: string | null; currency: string | null; attempts: number; ok: number; errors: number;
    input_tokens_reported: number | null; output_tokens_reported: number | null; ok_without_usage: number;
    cost: string | null; ok_cost_unknown: number; avg_latency_ms: number | null; is_test: boolean; fallback_ok: number;
}
export interface Usage {
    days: number; group_by: string; rows: UsageRow[];
    counters: Record<string, { requests: number; reserved_requests: number; cost_charged: string; reserved_cost: string }>;
    limits: Limits; range: { from: string; to: string; timezone: string };
}
export interface LimitBar {
    key: string; period: 'day' | 'month'; unit: 'requests' | 'cost'; used: number | string; reserved: number | string;
    limit: number | string | null; currency: string | null; reset_at: string; purpose?: string;
}
export interface TokenUse { input: number | null; output: number | null; ok_without_usage: number; ok_missing_pricing: number }
export interface LimitsStatusData {
    timezone: string; now: string; resets: { day: string; month: string }; currency: string | null; bars: LimitBar[];
    students: { limit: number | null; reset_at: string; active: number; max_used: number; at_limit: number; near_limit: number };
    tokens: { day: TokenUse; month: TokenUse; limit: null };
    concurrency: { per_process_limit: number; in_flight_all_processes: number };
    unsupported: string[]; external: { provider_limits: string };
}
export interface LimitWarning { key: string; purpose?: string | null; used: number | string; new_limit: number | string; students_over?: number; reset_at: string }
export interface UsageQuery { days?: number; date_from?: string; date_to?: string }
export interface LogItem {
    id: number; created_at: string; request_id: string | null; purpose: string; provider: string | null;
    model: string | null; hop: number; attempt: number; status: string; error_kind: string | null;
    error_message: string | null; latency_ms: number | null; input_tokens: number | null; output_tokens: number | null;
    cost: string | null; currency: string | null; cost_known: boolean; actor_kind: string | null;
    actor_ref: string | null; is_test: boolean;
}
export interface RemoteModel { id: string; display_name: string; context_window?: number | null; max_output_tokens?: number | null; registered: boolean }

const B = '/admin/ai';

export const aiAdmin = {
    catalog: () => data<Catalog>(adminApi.get(`${B}/catalog`)),
    overview: () => data<Overview>(adminApi.get(`${B}/overview`)),
    connections: (includeArchived = false) =>
        data<Connection[]>(adminApi.get(`${B}/connections`, { params: { include_archived: includeArchived } })),
    createConnection: (body: { provider: string; name: string; params: Record<string, string>; secrets: Record<string, string> }) =>
        data<Connection>(adminApi.post(`${B}/connections`, body)),
    updateConnection: (id: number, body: { name?: string; params?: Record<string, string>; secrets?: Record<string, string>; clear_secrets?: string[]; status?: string }) =>
        data<Connection>(adminApi.patch(`${B}/connections/${id}`, body)),
    archiveConnection: (id: number) => data<Connection>(adminApi.post(`${B}/connections/${id}/archive`)),
    testConnection: (id: number) =>
        data<{ ok: boolean | null; message: string; checked_at: string }>(adminApi.post(`${B}/connections/${id}/test`)),
    remoteModels: (id: number) => data<RemoteModel[]>(adminApi.get(`${B}/connections/${id}/remote-models`)),
    rotateSecrets: () => data<{ rotated: number; failed: number; active_version: string }>(adminApi.post(`${B}/secrets/rotate`)),
    models: () => data<AiModel[]>(adminApi.get(`${B}/models`)),
    createModel: (body: ModelInput & { connection_id: number; model_id: string }) => data<AiModel>(adminApi.post(`${B}/models`, body)),
    updateModel: (id: number, body: ModelInput) => data<AiModel>(adminApi.patch(`${B}/models/${id}`, body)),
    resetBreaker: (id: number) => data<{ ok: boolean }>(adminApi.post(`${B}/models/${id}/reset-breaker`)),
    routes: () => data<Route[]>(adminApi.get(`${B}/routes`)),
    putRoute: (purpose: string, body: Omit<Route, 'purpose' | 'label' | 'updated_at'>) =>
        data<Route>(adminApi.put(`${B}/routes/${purpose}`, body)),
    settings: () => data<Settings>(adminApi.get(`${B}/settings`)),
    putSettings: <K extends keyof Settings>(key: K, patch: Partial<Settings[K]>) =>
        data<Settings[K]>(adminApi.put(`${B}/settings/${key}`, patch)),
    test: (body: { model_id: number; prompt: string; system?: string; max_tokens?: number; temperature?: number | null; confirm_cost?: boolean }) =>
        data<TestResult>(adminApi.post(`${B}/test`, body)),
    usage: (q: UsageQuery, groupBy: string) => data<Usage>(adminApi.get(`${B}/usage`, { params: { ...q, group_by: groupBy } })),
    limitsStatus: () => data<LimitsStatusData>(adminApi.get(`${B}/limits`)),
    limitsPreview: (proposed: Partial<Limits>) => data<{ warnings: LimitWarning[] }>(adminApi.post(`${B}/limits/preview`, proposed)),
    logs: (params: { page?: number; page_size?: number; purpose?: string; status?: string; provider?: string }) =>
        data<{ total: number; page: number; page_size: number; items: LogItem[] }>(adminApi.get(`${B}/logs`, { params })),
};

// ---------------------------------------------------------------- playground / prompts
export interface SuiteItem { id: string; topic: string; prompt: string; kind: string }
export interface Suite { id: string; title: string; instruction: string; items: SuiteItem[] }
export interface PlaygroundRunInput {
    model_ids: number[]; system?: string; prompt?: string; suite?: 'math'; items?: string[];
    max_tokens?: number; temperature?: number | null; confirm_cost?: boolean; run_token?: string;
}
export interface Estimate {
    models: { model_id: number; name: string; requests: number; input_chars: number; estimate: string | null; currency: string | null; is_test: boolean }[];
    requests: number; total_known: string; unknown_price: string[]; needs_confirmation: boolean;
}
export interface MathCheck { format_ok: boolean; correct: boolean | null; parsed: string | null; detail: string | null }
export interface PlaygroundCell {
    model_id: number; model: string; provider: string; item: string | null; is_test: boolean; ok: boolean;
    text?: string; latency_ms?: number; input_tokens?: number | null; output_tokens?: number | null; cost?: string | null;
    currency?: string | null; check?: MathCheck; error?: string; message?: string; rating?: number;
    skipped?: boolean; after_cancel?: boolean; attempts_before_cancel?: number;
}
export interface PlaygroundSummary {
    model_id: number; model: string; is_test: boolean; requests: number; errors: number; math_correct: number | null;
    math_unparsed: number | null; format_ok: number | null; checked: number | null; avg_latency_ms: number | null;
    input_tokens: number | null; output_tokens: number | null; cost: string | null; cost_unknown: number;
}
export interface PlaygroundRun { id: number; cells: PlaygroundCell[]; summary: PlaygroundSummary[]; cancelled?: boolean; skipped?: number }
export interface PromptSummary { key: string; purpose: string; description: string; allowed_vars: string[]; published_version: number | null; drafts: number; uses_builtin: boolean }
export interface PromptVersion { version: number; status: 'draft' | 'published' | 'archived'; note: string | null; author_admin_id: number | null; created_at: string; published_at: string | null; content: string }
export interface PromptDetail {
    key: string; purpose: string; description: string; allowed_vars: string[]; builtin: string; active_text: string;
    active_version: number | null; guardrails: string; versions: PromptVersion[];
}

const P = `${B}/playground`;
export const aiPlayground = {
    suites: () => data<Suite[]>(adminApi.get(`${P}/suites`)),
    estimate: (body: PlaygroundRunInput) => data<Estimate>(adminApi.post(`${P}/estimate`, body)),
    run: (body: PlaygroundRunInput, signal?: AbortSignal) => data<PlaygroundRun>(adminApi.post(`${P}/run`, body, { signal, timeout: 300000 })),
    cancel: (token: string) => data<{ cancel_requested: boolean }>(adminApi.post(`${P}/run/${token}/cancel`)),
    rate: (runId: number, cell: number, rating: number) => data<{ ok: boolean }>(adminApi.post(`${P}/runs/${runId}/rate`, { cell, rating })),
};
export const aiPrompts = {
    list: () => data<PromptSummary[]>(adminApi.get(`${B}/prompts`)),
    get: (key: string) => data<PromptDetail>(adminApi.get(`${B}/prompts/${key}`)),
    createDraft: (key: string, content: string, note?: string) => data<PromptVersion>(adminApi.post(`${B}/prompts/${key}/versions`, { content, note })),
    publish: (key: string, version: number) => data<PromptVersion>(adminApi.post(`${B}/prompts/${key}/versions/${version}/publish`)),
    rollback: (key: string, version: number) => data<unknown>(adminApi.post(`${B}/prompts/${key}/rollback`, { version })),
    diff: (key: string, a: number, b: number) => data<{ diff: string[] }>(adminApi.get(`${B}/prompts/${key}/diff`, { params: { a, b } })),
    preview: (key: string, content: string, values: Record<string, string>) =>
        data<{ errors: string[]; rendered: string; missing_values: string[] }>(adminApi.post(`${B}/prompts/${key}/preview`, { content, values })),
};

// ---------------------------------------------------------------- platform
export interface FlagState {
    key: string; label: string; default: boolean; audience: string; critical: boolean; description: string; wired?: boolean;
    enabled: boolean; rules: { roles?: string[]; groups?: number[]; users?: number[] }; overridden: boolean;
}
export interface FlagChange { id: number; key: string; old: unknown; new: { enabled: boolean; rules: unknown }; reason: string | null; admin_id: number | null; created_at: string }

export interface FeedbackEvent { kind: string; payload: Record<string, unknown>; admin_id: number | null; created_at: string }
export interface FeedbackItem {
    id: number; category: string; message: string; context: Record<string, string>; ref_type: string | null;
    ref_id: string | null; status: string; created_at: string; updated_at: string;
    priority?: string; assignee_admin_id?: number | null; user_id?: number | null; events?: FeedbackEvent[];
}

export const platformAdmin = {
    flags: () => data<FlagState[]>(adminApi.get('/admin/feature-flags')),
    putFlag: (key: string, body: { enabled: boolean; rules: FlagState['rules']; reason?: string; confirm?: boolean }) =>
        data<FlagState>(adminApi.put(`/admin/feature-flags/${key}`, body)),
    flagChanges: () => data<FlagChange[]>(adminApi.get('/admin/feature-flags/changes')),
    feedback: (params: Record<string, string | number | undefined>) =>
        data<{ total: number; page: number; page_size: number; counts: Record<string, number>; items: FeedbackItem[] }>(
            adminApi.get('/admin/feedback', { params })),
    feedbackDetail: (id: number) => data<FeedbackItem>(adminApi.get(`/admin/feedback/${id}`)),
    updateFeedback: (id: number, body: { status?: string; priority?: string; assignee_admin_id?: number; unassign?: boolean }) =>
        data<FeedbackItem>(adminApi.patch(`/admin/feedback/${id}`, body)),
    addFeedbackNote: (id: number, body: { text: string; reply: boolean }) =>
        data<FeedbackItem>(adminApi.post(`/admin/feedback/${id}/notes`, body)),
    system: () => data<SystemStatus>(adminApi.get('/admin/system')),
    queue: () => data<QueueStatus>(adminApi.get('/admin/system/queue')),
    retryItem: (orderId: number, itemId: number) => data<unknown>(adminApi.post(`/admin/ai/orders/${orderId}/items/${itemId}/retry`)),
    cancelItem: (orderId: number, itemId: number) =>
        data<{ cancelled: number; cancel_requested: number; quota_refunded: number }>(adminApi.post(`/admin/ai/orders/${orderId}/items/${itemId}/cancel`)),
};

export type WorkerState = 'starting' | 'db_unavailable' | 'schema_mismatch' | 'queue_error' | 'ready' | 'unknown';
export interface QueueWorker {
    id: string; age_s: number; item_id: number | null; processed: number; failed: number; stopping: boolean; uptime_s: number;
    /** Сигнал «жив» ≠ готовность: обрабатывает очередь только state === 'ready'. */
    state: WorkerState; detail: string | null;
}
export interface QueueItem {
    id: number; order_id: number; status: string; attempts: number; failure_reason: string | null; locked_by: string | null;
    locked_until: string | null; cancel_requested: boolean; started_at: string | null; finished_at: string | null; retryable: boolean;
}
export interface QueueStatus {
    workers: QueueWorker[]; workers_ready: number; heartbeat_ttl_s: number;
    counts: { pending: number; processing: number; ready: number; failed: number; cancelled: number };
    oldest_pending_age_s: number | null;
    stats_24h: { finished: number; ready: number; failed: number; cancelled: number; avg_s: number | null; max_s: number | null };
    running: QueueItem[]; failed: QueueItem[]; attention: boolean;
}

export interface SystemCheck { name: string; status: 'ok' | 'degraded' | 'down' | 'unknown' | 'not_configured'; detail: string | null; latency_ms: number | null }
export interface SystemStatus {
    version: string; environment: string; started_at: string; uptime_s: number;
    checks: SystemCheck[];
    migrations: { current: string | null; head: string | null; up_to_date: boolean | null };
    requests: {
        window_s: number; total: number; errors_5xx: number; errors_4xx: number; p50_ms: number | null; p95_ms: number | null;
        slowest: { path: string; p95_ms: number | null; count: number }[];
        /** shared — все процессы (Redis); process — только этот процесс (Redis недоступен). */
        source?: 'shared' | 'process'; approximate?: boolean; partial?: boolean;
    };
    errors_by_class: Record<string, number>;
    recent_errors?: { ts: number; class: string; path: string; request_id: string | null }[];
    ai: {
        connections_failing: number; open_breakers: number; last_24h_errors: number; unavailable?: boolean;
        last_24h_ok?: number; last_24h_input_tokens?: number; last_24h_output_tokens?: number;
        last_24h_cost?: { currency: string; amount: string }[]; last_24h_cost_unknown?: number;
    };
}
