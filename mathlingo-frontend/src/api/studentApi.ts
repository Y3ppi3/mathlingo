// src/api/studentApi.ts
import axios from "axios";
import { purgeLegacyUserStorage } from "../utils/legacyStorage";
import { notifySessionExpired } from "../context/authSignal";
import { API_BASE } from "../config/apiBase";
import { fetchCsrfToken, installCsrf } from "./csrf";
import { assignmentContext, isPreviewMode } from "../games/learningContext";
import { previewAdapter } from "./previewAdapter";
import { FEATURE_DISABLED_EVENT, MAINTENANCE_EVENT } from "./events";

const API_URL = API_BASE;

// Создаем экземпляр API
export const api = axios.create({
    baseURL: API_URL,
    withCredentials: true, // Сессия — httpOnly-кука, JS её не видит и не хранит
    headers: {
        "Content-Type": "application/json",
    },
});

// CSRF для мутирующих запросов (и повтор после протухшего токена) — общий
// модуль для студенческой и админской сессий, см. src/api/csrf.ts. Раньше
// здесь же в заголовок Authorization подставлялись токены из localStorage:
// админский Bearer-токен, доступный любому XSS (SEC-004).
installCsrf(api);

// Предпросмотр администратора (src/games/learningContext.ts): запросы игры
// обслуживает previewAdapter — без записи прогресса, телеметрии и попыток.
// Перехватчик CSRF асинхронный, поэтому цепочка идёт в микрозадаче после
// вызова. Наш зарегистрирован последним и выполняется первым; PreviewScope
// снимает флаг только макрозадачей позже — запрос, выпущенный при закрытии
// предпросмотра, всё равно попадёт сюда.
api.interceptors.request.use((config) => {
    if (isPreviewMode()) config.adapter = previewAdapter;
    return config;
});

api.interceptors.response.use(
    (response) => response,
    async (error) => {
        // Аккаунт деактивирован администратором уже ПОСЛЕ выдачи токена
        // (см. app/auth.py get_current_user) — токен ещё формально валиден,
        // но доступ закрыт. Раньше пользователь просто видел обрыв
        // очередного запроса без объяснений; теперь — выходим и объясняем.
        if (
            error.response && error.response.status === 403 &&
            error.response.data?.detail === 'Аккаунт деактивирован' &&
            window.location.pathname !== '/account-deactivated'
        ) {
            purgeLegacyUserStorage();
            window.location.href = '/account-deactivated';
        }

        // Сессия истекла/отозвана посреди работы — просим AuthProvider
        // перепроверить её (он сам запросит /api/me и станет «гостем»).
        // /api/me исключён: это и есть проверка, иначе получится цикл;
        // эндпоинты входа/регистрации отвечают 401 на неверный пароль.
        // Режим обслуживания (флаг maintenance_mode): сервер отвечает 503 с
        // code=maintenance — показываем баннер вместо «непонятной ошибки».
        if (error.response?.status === 503 && error.response.data?.code === 'maintenance') {
            window.dispatchEvent(new CustomEvent(MAINTENANCE_EVENT));
        }
        // Функция выключена флагом, пока страница была открыта: интерфейс
        // перечитает флаги и спрячет раздел (доступ всё равно проверяет сервер).
        const detail = error.response?.data?.detail;
        if (error.response?.status === 404 && detail && typeof detail === 'object' && detail.code === 'feature_disabled') {
            window.dispatchEvent(new CustomEvent(FEATURE_DISABLED_EVENT, { detail: { feature: String(detail.feature ?? '') } }));
        }

        const url: string = error.config?.url ?? '';
        if (
            error.response?.status === 401 &&
            url !== '/api/me' &&
            !/\/api\/(login|register|forgot-password|reset-password)/.test(url)
        ) {
            notifySessionExpired();
        }

        return Promise.reject(error);
    }
);

// Функция для принудительного обновления CSRF-токена
export const refreshCsrfToken = async () => (await fetchCsrfToken('user')) !== null;

// --- Функции для обычных пользователей ---

export const registerUser = async (username: string, email: string, password: string, role: "student" | "teacher" = "student") => {
    try {
        // Роль ученика — по умолчанию на сервере; поле шлём только для преподавателя,
        // чтобы обычная регистрация работала и со старым backend.
        const response = await api.post("/api/register/", { username, email, password, ...(role === "teacher" ? { role } : {}) });
        return response.data;
    } catch (error) {
        console.error("Ошибка регистрации:", error);
        throw error;
    }
};

export const loginUser = async (email: string, password: string) => {
    try {
        const response = await api.post("/api/login/", { email, password });
        return response.data;
    } catch (error) {
        console.error("Ошибка входа:", error);
        throw error;
    }
};

// Сброс пароля (R4) — /request всегда 204 независимо от того, существует
// ли email (см. app/routes/password_reset.py), поэтому фронтенду не нужно
// (и не следует) различать "email не найден" от "письмо отправлено".
export const requestPasswordReset = async (email: string): Promise<void> => {
    await api.post("/api/password-reset/request", { email });
};

export const confirmPasswordReset = async (token: string, newPassword: string): Promise<void> => {
    await api.post("/api/password-reset/confirm", { token, new_password: newPassword });
};

// --- Функции для администраторов ---

// Здесь жили loginAdmin/registerAdmin/fetchAllUsers/fetchAllTasks — обращения
// к /admin/* через СТУДЕНЧЕСКИЙ инстанс, который не подставляет Bearer-токен
// админа. Ими никто не пользовался (иначе бы сломалось), а рабочие версии
// лежат в api/adminApi.ts. Убраны, чтобы не оказаться подхваченными по ошибке.

// --- Функции для работы с заданиями ---

export const fetchTaskById = async (taskId: number) => {
    try {
        const response = await api.get(`/admin/tasks/${taskId}`);
        return response.data;
    } catch (error) {
        console.error(`Ошибка получения задания ${taskId}:`, error);
        throw error;
    }
};

export const createTask = async (taskData: {
    title: string;
    description?: string;
    subject: string;
    owner_id?: number;
}) => {
    try {
        const response = await api.post("/admin/tasks", taskData);
        return response.data;
    } catch (error) {
        console.error("Ошибка создания задания:", error);
        throw error;
    }
};

export const updateTask = async (
    taskId: number,
    taskData: {
        title?: string;
        description?: string;
        subject?: string;
        owner_id?: number;
    }
) => {
    try {
        const response = await api.put(`/admin/tasks/${taskId}`, taskData);
        return response.data;
    } catch (error) {
        console.error(`Ошибка обновления задания ${taskId}:`, error);
        throw error;
    }
};

export const deleteTask = async (taskId: number) => {
    try {
        await api.delete(`/admin/tasks/${taskId}`);
        return true;
    } catch (error) {
        console.error(`Ошибка удаления задания ${taskId}:`, error);
        throw error;
    }
};

export const getUserTasks = async () => {
    try {
        const response = await api.get("/api/tasks/");
        return response.data;
    } catch (error) {
        console.error("Ошибка получения заданий пользователя:", error);
        throw error;
    }
};

// --- Функции для карт и геймификации ---

export const fetchMapData = async (subjectId: number) => {
    try {
        // Получаем доступные карты для предмета
        const mapsResponse = await api.get(`/gamification/maps/${subjectId}`);
        const maps = mapsResponse.data;

        if (!maps || maps.length === 0) {
            throw new Error('Карты не найдены для этого предмета');
        }

        // Берем первую карту (для простоты)
        const mapId = maps[0].id;

        // Получаем детальные данные карты с прогрессом пользователя
        const mapDataResponse = await api.get(`/gamification/maps/${mapId}/data`);
        return mapDataResponse.data;
    } catch (error) {
        console.error('Ошибка при получении данных карты:', error);
        throw error;
    }
};

// API для групп заданий
export const fetchTaskGroup = async (groupId: number) => {
    try {
        // Меняем метод на POST, так как бэкенд не принимает GET запросы
        const response = await api.post(`/gamification/task-groups/${groupId}/data`);
        return response.data;
    } catch (error) {
        console.error('Ошибка при получении группы заданий:', error);

        // Дополнительная обработка для более подробной диагностики
        if (axios.isAxiosError(error)) {
            const statusCode = error.response?.status;
            const errorMessage = error.response?.data?.detail || error.message;
            console.error(`Код ошибки: ${statusCode}, Сообщение: ${errorMessage}`);

            // Если ошибка 405 (метод не разрешен), пробуем альтернативный путь
            if (statusCode === 405) {
                try {
                    console.log('Пробуем альтернативный путь...');
                    const altResponse = await api.get(`/api/games/${groupId}`);
                    return altResponse.data;
                } catch (altError) {
                    console.error('Альтернативный запрос также не сработал:', altError);
                }
            }
        }

        throw error;
    }
};

// API для отправки ответов на задания
export const submitTaskAnswer = async (
    taskId: number,
    answer: string,
    timeSpentMs?: number,
    hintsUsed: number = 0,
) => {
    try {
        const response = await api.post('/gamification/submit-answer', {
            task_id: taskId,
            answer: answer,
            time_spent_ms: timeSpentMs,
            hints_used: hintsUsed,
        });
        return response.data;
    } catch (error) {
        console.error('Ошибка при отправке ответа:', error);
        throw error;
    }
};

// Диагностика по теме (R2 task 3)
export interface DiagnosticTask {
    id: number;
    title: string;
    content: string;
    options?: string[];
    answer_type: 'single_answer' | 'multiple_choice';
}

export interface DiagnosticData {
    id: number;
    skill_id: number;
    tasks: DiagnosticTask[];
}

export interface DiagnosticAnswer {
    task_id: number;
    answer: string;
    time_spent_ms?: number;
    hints_used?: number;
}

export interface MasteryResult {
    skill_id: number;
    level: 'basic' | 'standard' | 'advanced';
    confidence: number;
    sample_size: number;
    factors: { accuracy: number; avg_time_ratio: number | null; hints_rate: number } | null;
}

export interface DiagnosticSubmitResult {
    results: { task_id: number; is_correct: boolean }[];
    correct_count: number;
    total_count: number;
    mastery: MasteryResult;
}

export const fetchSkillDiagnostic = async (skillId: number): Promise<DiagnosticData> => {
    const response = await api.get(`/gamification/skills/${skillId}/diagnostic`);
    return response.data;
};

export const submitDiagnostic = async (diagnosticId: number, answers: DiagnosticAnswer[]): Promise<DiagnosticSubmitResult> => {
    const response = await api.post(`/gamification/diagnostics/${diagnosticId}/submit`, { answers });
    return response.data;
};

export const fetchSkillMastery = async (skillId: number): Promise<MasteryResult> => {
    const response = await api.get(`/gamification/skills/${skillId}/mastery`);
    return response.data;
};

// Уровень с "причиной" + временный выбор соседнего (R2 task 4)
export type SkillLevelValue = 'basic' | 'standard' | 'advanced';

export interface LevelOverrideInfo {
    chosen_level: SkillLevelValue;
    reason: string;
    expires_at: string;
}

export interface SkillLevel {
    skill_id: number;
    computed_level: SkillLevelValue | null;
    confidence: number;
    sample_size: number;
    factors: { accuracy: number; avg_time_ratio: number | null; hints_rate: number } | null;
    override: LevelOverrideInfo | null;
    effective_level: SkillLevelValue | null;
}

export const fetchSkillLevel = async (skillId: number): Promise<SkillLevel> => {
    const response = await api.get(`/gamification/skills/${skillId}/level`);
    return response.data;
};

export const setSkillLevelOverride = async (skillId: number, chosenLevel: SkillLevelValue): Promise<SkillLevel> => {
    const response = await api.post(`/gamification/skills/${skillId}/level-override`, { chosen_level: chosenLevel });
    return response.data;
};

export const clearSkillLevelOverride = async (skillId: number): Promise<SkillLevel> => {
    const response = await api.delete(`/gamification/skills/${skillId}/level-override`);
    return response.data;
};

// Конфиг игрового сценария (R3 task 3) — DerivFall больше не хранит задания
// в коде, а запрашивает текущий опубликованный сценарий шаблона здесь.
export interface DerivFallProblemConfig {
    id: string;
    problem: string;
    options: string[];
    answer: string;
    difficulty: 'easy' | 'medium' | 'hard';
}

export interface DerivFallGameConfig {
    difficulty: number;
    time_limit: number;
    problems: DerivFallProblemConfig[];
}

// R3 task 4
export interface IntegralBuilderProblemConfig {
    id: string;
    question: string;
    solution_pieces: string[];
    distractors: string[];
    difficulty: 'easy' | 'medium' | 'hard';
}

export interface IntegralBuilderGameConfig {
    initial_difficulty: number;
    time_limit: number;
    problems: IntegralBuilderProblemConfig[];
}

export interface MathLabTaskConfig {
    id: string;
    type: 'analyze' | 'find' | 'calculate' | 'limit' | 'series' | 'slope';
    question: string;
    function_expression: string;
    correct_answer: string;
    options?: string[];
    difficulty: number;
    hints: string[];
    // Точка приближения (R4, mode="limits") — "2", "infinity", "-infinity".
    approach_x?: string | null;
    // Точка старта траектории [x0, y0] (R4, mode="slopefield").
    start_point?: [number, number] | null;
}

export interface MathLabGameConfig {
    mode: 'derivatives' | 'integrals' | 'limits' | 'series' | 'slopefield';
    difficulty: number;
    tasks: MathLabTaskConfig[];
}

// Мапперы snake_case (API) -> camelCase (пропсы компонентов) — общие для
// GamePage.tsx (студенческий рендер) и admin GameScenariosPanel.tsx
// (live-предпросмотр "от лица ученика" при конструировании сценария).
export interface IntegralBuilderProblemProp {
    id: string;
    question: string;
    solutionPieces: string[];
    distractors: string[];
    difficulty: 'easy' | 'medium' | 'hard';
}

export const mapIntegralBuilderProblems = (problems: IntegralBuilderProblemConfig[]): IntegralBuilderProblemProp[] =>
    problems.map(p => ({
        id: p.id,
        question: p.question,
        solutionPieces: p.solution_pieces,
        distractors: p.distractors,
        difficulty: p.difficulty,
    }));

export interface MathLabTaskProp {
    id: string;
    type: 'analyze' | 'find' | 'calculate' | 'limit';
    question: string;
    functionExpression: string;
    correctAnswer: string;
    options?: string[];
    difficulty: number;
    hints: string[];
    approachX?: string | null;
}

export const mapMathLabTasks = (tasks: MathLabTaskConfig[]): MathLabTaskProp[] =>
    tasks.map(t => ({
        id: t.id,
        // Общий конфиг допускает series/slope (для др. режимов); в MathLab
        // (derivatives/integrals) приходят только analyze/find/calculate/limit.
        type: t.type as MathLabTaskProp['type'],
        question: t.question,
        functionExpression: t.function_expression,
        correctAnswer: t.correct_answer,
        options: t.options,
        difficulty: t.difficulty,
        hints: t.hints,
        approachX: t.approach_x,
    }));

// mode="limits" (R4, игра "Приближение") гарантирует approach_x/options на
// бэкенде (см. game_config.py) — здесь просто сужаем тип под это
// гарантированное подмножество, без доп. проверок в компоненте игры.
export interface LimitsTaskProp {
    id: string;
    question: string;
    functionExpression: string;
    approachX: string;
    correctAnswer: string;
    options: string[];
    difficulty: number;
    hints: string[];
}

export const mapLimitsTasks = (tasks: MathLabTaskConfig[]): LimitsTaskProp[] =>
    tasks.map(t => ({
        id: t.id,
        question: t.question,
        functionExpression: t.function_expression,
        approachX: t.approach_x as string,
        correctAnswer: t.correct_answer,
        options: t.options as string[],
        difficulty: t.difficulty,
        hints: t.hints,
    }));

// mode="series" (R4, игра "Наполнение") — function_expression здесь
// хранит формулу общего члена a(n) (переменная n, не x), см. game_config.py.
export interface SeriesTaskProp {
    id: string;
    question: string;
    termExpression: string;
    correctAnswer: string;
    options: string[];
    difficulty: number;
    hints: string[];
}

export const mapSeriesTasks = (tasks: MathLabTaskConfig[]): SeriesTaskProp[] =>
    tasks.map(t => ({
        id: t.id,
        question: t.question,
        termExpression: t.function_expression,
        correctAnswer: t.correct_answer,
        options: t.options as string[],
        difficulty: t.difficulty,
        hints: t.hints,
    }));

// mode="slopefield" (R4, игра "Наклон") — function_expression здесь хранит
// правую часть ОДУ f(x,y) в dy/dx = f(x,y) (переменные x И y), см.
// game_config.py. options — явные формулы y(x) кандидатных кривых, они же
// строки для отображения (тот же паттерн, что у limits/series).
export interface SlopeFieldTaskProp {
    id: string;
    question: string;
    fieldExpression: string;
    startPoint: [number, number];
    correctAnswer: string;
    options: string[];
    difficulty: number;
    hints: string[];
}

export const mapSlopeFieldTasks = (tasks: MathLabTaskConfig[]): SlopeFieldTaskProp[] =>
    tasks.map(t => ({
        id: t.id,
        question: t.question,
        fieldExpression: t.function_expression,
        startPoint: t.start_point as [number, number],
        correctAnswer: t.correct_answer,
        options: t.options as string[],
        difficulty: t.difficulty,
        hints: t.hints,
    }));

export interface ActiveGameScenario<TConfig> {
    id: number;
    template_key: string;
    config: TConfig;
    level_range: number[] | null;
}

export const fetchActiveGameScenario = async <TConfig,>(templateKey: string, mode?: string): Promise<ActiveGameScenario<TConfig>> => {
    const response = await api.get(`/gamification/game-scenarios/active/${templateKey}`, { params: mode ? { mode } : undefined });
    return response.data;
};

// R3 task 6: одна попытка на всю сыгранную сессию (не на каждый
// внутриигровой ответ) — см. app/services/game_attempts.py на бэкенде.
export interface AssignmentRecordResult {
    recorded: boolean;
    completed?: boolean;
    reason?: string;
}

export interface GameAttemptSubmission {
    is_correct: boolean;
    assignment?: AssignmentRecordResult | null;
}

export const submitGameAttempt = async (
    scenarioId: number,
    score: number,
    maxScore: number,
    timeSpentMs?: number,
): Promise<GameAttemptSubmission> => {
    const response = await api.post(`/gamification/game-scenarios/${scenarioId}/submit-attempt`, {
        score, max_score: maxScore, time_spent_ms: timeSpentMs, ...assignmentContext(),
    });
    return response.data;
};

// Сводка для Dashboard.tsx (R4) — реальная активность/очки/прогресс по
// темам вместо захардкоженных STATS/RECENT/TOPICS_PROGRESS. Раньше здесь
// был fetchUserProgress(), дёргавший несуществующий /gamification/progress
// (мёртвый код — ни разу не вызывался, эндпоинта не было вовсе).
export interface StudentActivityStats {
    total_attempts: number;
    accuracy_pct: number;
    streak_days: number;
    // Минуты, а не часы: в часах у обычного ученика выходило «0.1 ч».
    total_time_minutes: number;
    total_points: number;
    // Игры с внутренним маршрутом лежат в user_game_progress, а не в attempts.
    games_played: number;
    game_levels_done: number;
    game_stars: number;
}

export type ActivityKind = 'task' | 'exam' | 'game' | 'diagnostic';

export interface StudentActivityItem {
    id: number;
    kind: ActivityKind;
    title: string;
    topic: string;
    icon: string | null;
    // null у игрового уровня: там результат измеряется звёздами.
    is_correct: boolean | null;
    stars: number | null;
    time_spent_ms: number | null;
    created_at: string;
}

export interface StudentTopicProgress {
    skill_id: number;
    skill_name: string;
    level: 'basic' | 'standard' | 'advanced';
    progress_pct: number;
    done: number;
}

export interface StudentGamesProgress {
    category: string;
    games: number;
    levels: number;
    stars: number;
    max_stars: number;
}

export interface StudentDashboard {
    activity: StudentActivityStats;
    recent_activity: StudentActivityItem[];
    topics_progress: StudentTopicProgress[];
    games_progress: StudentGamesProgress[];
}

export const fetchStudentDashboard = async (): Promise<StudentDashboard> => {
    const response = await api.get('/gamification/dashboard');
    return response.data;
};

// ---------------------------------------------------------------------------
// Мини-игры. Все мутирующие вызовы идут через общий api-инстанс, поэтому
// X-CSRF-Token проставляется автоматически (см. интерцептор выше) —
// телеметрия и прогресс не теряются на 403, в отличие от raw fetch.
// ---------------------------------------------------------------------------

// Должен совпадать с каталогом (app/services/game_catalog.py): бэкенд
// валидирует game_id по нему и отдаёт 422 на незнакомую игру. Ошибки
// телеметрии и прогресса обвязка игр глотает намеренно (они не должны ронять
// геймплей), поэтому расхождение здесь не падает, а тихо теряет рекорды.
export type GameId =
    | 'gauss_jordan' | 'eigen_arrow' | 'breach_echelon' | 'rank_recipe' | 'basis_empire'
    | 'velocity_run' | 'growth_garden' | 'rain_bracket' | 'integrator_shield'
    | 'convergence_solitaire'
    | 'exposure_frame'
    | 'infinite_descent'
    | 'infinite_deck'
    | 'limit_reach'
    | 'brake_line'
    | 'wind_throw'
    | 'tangent_beat'
    | 'balance-scales' | 'number-line' | 'speed-math'
    | 'deriv-fall' | 'integral-builder' | 'limits-approach' | 'series-filling' | 'slope-field';

export interface GameEvent {
    event_type: string;
    payload?: Record<string, unknown>;
    // Время события на клиенте — важно для порядка при офлайн-очереди (Фаза 7).
    client_ts?: string;
}

export interface GameEventsBatch {
    game_id: GameId;
    // Нет session_id -> сервер откроет новую сессию и вернёт её id.
    session_id?: number;
    events: GameEvent[];
    end_session?: boolean;
}

export interface GameEventsBatchResult {
    session_id: number;
    accepted: number;
}

export const postGameEvents = async (batch: GameEventsBatch): Promise<GameEventsBatchResult> => {
    const response = await api.post('/api/games/events', batch);
    return response.data;
};

export interface GameProgress {
    game_id: string;
    level_id: string;
    best_stars: number;
    best_metric: number | null;
    completed_at: string | null;
    /** Только в ответе на запись: что стало с назначением (если игра открыта из него). */
    assignment?: AssignmentRecordResult | null;
}

export const getGameProgress = async (gameId?: GameId): Promise<GameProgress[]> => {
    const response = await api.get('/api/games/progress', { params: gameId ? { game_id: gameId } : undefined });
    return response.data;
};

export const upsertGameProgress = async (
    gameId: GameId,
    levelId: string,
    stars: number,
    metric?: number,
): Promise<GameProgress> => {
    const response = await api.post('/api/games/progress', {
        game_id: gameId, level_id: levelId, stars, metric, ...assignmentContext(),
    });
    return response.data;
};

export interface GameLevelConfig {
    level_id: string;
    title: string;
    difficulty: number;
    params: Record<string, unknown>;
}

export interface GameLevels {
    game_id: string;
    levels: GameLevelConfig[];
}

export const getGameLevels = async (gameId: GameId): Promise<GameLevels> => {
    const response = await api.get(`/api/games/levels/${gameId}`);
    return response.data;
};

// --- Сохранение состояния (для игр, у которых есть жизнь между заходами) ---

export interface GameState<T = Record<string, unknown>> {
    game_id: string;
    // null — сохранения ещё нет: первый заход, а не ошибка.
    state: T | null;
    updated_at: string | null;
    // Время СЕРВЕРА. Idle-начисление считается от него, а не от часов
    // устройства, иначе перевод времени вперёд начислял бы ресурс за
    // оффлайн, которого не было.
    server_time: string;
}

export const getGameState = async <T = Record<string, unknown>>(gameId: GameId): Promise<GameState<T>> => {
    const response = await api.get(`/api/games/state/${gameId}`);
    return response.data;
};

export const putGameState = async <T = Record<string, unknown>>(
    gameId: GameId, state: T,
): Promise<GameState<T>> => {
    const response = await api.put(`/api/games/state/${gameId}`, { state });
    return response.data;
};

// --- Диагностический квиз до/после (Фаза 6) ---

export type QuizType = 'pre' | 'post';

export interface AssessmentQuestion {
    id: string;
    concept: 'inverse' | 'eigen';
    prompt: string;
    options: string[];
}

export interface AssessmentQuiz {
    quiz_type: QuizType;
    max_score: number;
    already_taken: boolean;
    questions: AssessmentQuestion[];
}

export interface AssessmentStatus {
    pre_taken: boolean;
    post_taken: boolean;
    max_score: number;
}

export interface AssessmentResult {
    quiz_type: QuizType;
    score: number;
    max_score: number;
    primary_game: string | null;
    taken_at: string | null;
}

export const getAssessmentStatus = async (): Promise<AssessmentStatus> => {
    const response = await api.get('/api/games/assessment/status');
    return response.data;
};

export const getQuiz = async (quizType: QuizType): Promise<AssessmentQuiz> => {
    const response = await api.get(`/api/games/assessment/${quizType}`);
    return response.data;
};

export const submitQuiz = async (
    quizType: QuizType,
    answers: Record<string, number>,
): Promise<AssessmentResult> => {
    const response = await api.post(`/api/games/assessment/${quizType}`, { answers });
    return response.data;
};

// --- Единый каталог, уровень ученика и лидерборды ---

export type LearnerLevel = 'school' | 'student' | 'advanced';

export interface GameCatalogEntry {
    id: string;
    title: string;
    description: string;
    icon: string;
    category: string;
    levels: LearnerLevel[];
    launch: { kind: 'internal' | 'subject'; subject_hint?: string };
}

export const getGameCatalog = async (): Promise<GameCatalogEntry[]> => {
    const response = await api.get('/api/games/catalog');
    return response.data.entries;
};

export const getMyLevel = async (): Promise<LearnerLevel | null> => {
    const response = await api.get('/api/me');
    return (response.data.level as LearnerLevel | null) ?? null;
};

export const setMyLevel = async (level: LearnerLevel | null): Promise<LearnerLevel | null> => {
    const response = await api.put('/api/me/level', { level });
    return response.data.level ?? null;
};

export interface LeaderboardEntry {
    rank: number;
    user_id: number;
    username: string;
    stars: number;
    levels_completed: number;
}

export interface Leaderboard {
    game_id: string | null;
    entries: LeaderboardEntry[];
    me: LeaderboardEntry | null;
}

export const getLeaderboard = async (gameId?: string, limit?: number): Promise<Leaderboard> => {
    const params: Record<string, string | number> = {};
    if (gameId) params.game_id = gameId;
    if (limit) params.limit = limit;
    const response = await api.get('/api/games/leaderboard', { params });
    return response.data;
};
// --- Курс подготовки к ЕГЭ/ОГЭ (Ф3) ---

export interface ExamTask {
    id: number;
    exam: string;
    track: string | null;
    task_number: number | null;
    topic: string | null;
    difficulty: number;
    statement: string;
    answer_type: string;
    choices: string[] | null;
}

export interface ExamAttemptResult {
    correct: boolean;
    correct_answer: string;
    solution: string | null;
}

export interface ExamProgressItem {
    task_number: number | null;
    topic: string | null;
    total: number;
    solved: number;
    attempts: number;
    correct: number;
    accuracy: number | null;
    mastered: boolean;
}

export interface ExamProgress {
    exam: string | null;
    track: string | null;
    total_tasks: number;
    solved_tasks: number;
    attempts: number;
    correct: number;
    accuracy: number | null;
    mastered_numbers: number;
    items: ExamProgressItem[];
}

export interface ExamFilters {
    exam?: string;
    track?: string;
    topic?: string;
    task_number?: number;
}

export const getExamProgress = async (exam?: string, track?: string): Promise<ExamProgress> => {
    const response = await api.get('/api/exam/progress', { params: { exam, track } });
    return response.data;
};

export const getNextExamTask = async (filters: ExamFilters): Promise<ExamTask> => {
    const response = await api.get('/api/exam/next', { params: filters });
    return response.data;
};

export const submitExamAnswer = async (
    taskId: number,
    answer: string,
    timeSpentMs?: number,
    hintsUsed = 0,
): Promise<ExamAttemptResult> => {
    const response = await api.post('/api/exam/attempt', {
        task_id: taskId,
        answer,
        time_spent_ms: timeSpentMs,
        hints_used: hintsUsed,
    });
    return response.data;
};

// Подсказка Чубзика (LEARNING_ASSISTANT.md): только ключ перевода и числа из
// условия — ни ответа, ни разбора сервер сюда не кладёт.
export interface ExamHint {
    task_id: number;
    level: number;
    max_level: number;
    category: string;
    key: string;
    params: Record<string, number | string>;
    animation: string;
    has_more: boolean;
    // Чубзик 3.0 (LEARNING_ASSISTANT.md): AI-пояснение в дополнение к
    // подсказке выше. ai_text — недоверенный текст модели, выводится только
    // как текст. ai_status: ok | disabled | off | unavailable | limit | filtered.
    mode?: 'deterministic' | 'hybrid' | 'ai' | 'off';
    ai_status?: string;
    ai_text?: string | null;
    ai_is_test?: boolean;
}

export interface ExamHintContext {
    attempts?: number;
    last_answer?: string;
    locale?: string;
}

export const requestExamHint = async (
    taskId: number, level: number, ctx: ExamHintContext = {}, signal?: AbortSignal,
): Promise<ExamHint> => {
    const body: Record<string, unknown> = { level };
    if (ctx.attempts !== undefined) body.attempts = ctx.attempts;
    if (ctx.last_answer) body.last_answer = ctx.last_answer.slice(0, 200);
    if (ctx.locale) body.locale = ctx.locale;
    const response = await api.post(`/api/exam/tasks/${taskId}/hint`, body, { signal });
    return response.data;
};

// --- Внешний вид Чубзика -------------------------------------------------

export interface MascotPreferencesPayload {
    palette: string | null;
    style: string | null;
    animations: boolean | null;
}

/** Полная замена настроек Чубзика; null в поле — значение по умолчанию. */
export const updateMascotPreferences = async (prefs: MascotPreferencesPayload): Promise<MascotPreferencesPayload> => {
    const response = await api.put<MascotPreferencesPayload>('/api/me/mascot', prefs);
    return response.data;
};


// --- Учебный маршрут и назначения (docs/LEARNING_ARCHITECTURE.md) ---

export type RouteSource = 'individual' | 'group' | 'default' | 'auto' | 'catalog';
export type StageStatus = 'done' | 'available' | 'locked' | 'unavailable';

export interface LearningGameBrief {
    id: GameId;
    title: string;
    icon: string;
    launch: { kind: 'internal' | 'subject'; subject_hint?: string };
}

export interface LearningStage {
    key: string;
    title: string;
    content: { type: 'game'; id: GameId } | { type: 'topic'; id: number; subject_id: number; retry: boolean };
    requires: string[];
    status: StageStatus;
    game: LearningGameBrief | null;
    category?: string;
}

export interface LearningIssue {
    code: string;
    message: string;
    assignment_id?: number;
}

export interface LearningRoute {
    source: RouteSource;
    map: { id: number; version: number; title: string } | null;
    assignment_id: number | null;
    stages: LearningStage[];
    warnings: LearningIssue[];
}

export interface MyAssignment {
    id: number;
    title: string;
    note: string | null;
    due_at: string | null;
    content_type: 'game' | 'map' | 'topic';
    /** Кто назначил; null — сотрудник MathLingo. */
    teacher?: string | null;
    /** Только у тем: not_started | in_progress | failed | completed. */
    state?: string;
    content_id: string;
    status: 'active' | 'completed' | 'unavailable' | 'withdrawn';
    problem: LearningIssue | null;
    stages: LearningStage[];
    done_count: number;
    total_count: number;
    completed_at: string | null;
    /** Только в профиле для админа: назначение прежней группы, по которому есть выполненное. */
    former?: boolean;
}

export const getLearningRoute = async (): Promise<LearningRoute> => (await api.get('/api/learning/route')).data;
export const getMyAssignments = async (): Promise<MyAssignment[]> => (await api.get('/api/learning/assignments')).data;


// --- Пилот по производным (docs/ADAPTIVE_LEARNING.md), флаг adaptive_learning ---

export type PilotStep = 'diagnostic' | 'practice' | 'recheck';

export interface PilotSetState {
    group_id: number;
    total: number;
    done: boolean;
    answered_task_ids: number[];
    /** Верные первые ответы; только после всего набора. */
    correct: number | null;
    /** Только у повторной проверки: выполнен ли критерий навыка; null — набор не пройден или критерия нет. */
    passed?: boolean | null;
}

/** Описание навыка из учебного набора. */
export interface PilotSkillMeta {
    prerequisites: string[];
    course: { title: string; section: string; url: string } | null;
    /** Своя формулировка критерия; без неё текст строится из min_correct. */
    criterion: string | null;
    min_correct: number;
    minutes: number;
    /** Исследование перед практикой. */
    explorer: 'limits' | 'series' | null;
}

export interface PilotSkill {
    skill_id: number;
    subject_id: number;
    subject_name: string;
    code: string;
    name: string;
    meta: PilotSkillMeta | null;
    diagnostic: { diagnostic_id: number; total: number; done: boolean };
    practice: PilotSetState;
    recheck: PilotSetState;
    /** Текущий круг после несданной проверки; первые результаты выше не меняются. */
    retry: PilotRetry | null;
    next: PilotStep | null;
}

export interface PilotRetry {
    attempt: number;
    previous: { correct: number; total: number };
    practice: PilotSetState;
    recheck: PilotSetState;
}

/** Чем ИИ помогает в практике (ВКР-09): подсказка и разбор неверного ответа. */
export type AssistantAction = 'hint' | 'mistake';

export interface PilotOverview {
    assignment: { id: number; title: string; due_at: string | null } | null;
    skills: PilotSkill[];
    assistant?: AssistantAction[];
}

export interface LessonAIReply {
    status: 'ok' | 'limit' | 'unavailable' | 'filtered';
    text: string | null;
    is_test: boolean;
}

export const askLessonAI = async (body: {
    action: AssistantAction; task_id: number; answer?: string; locale: string; visit_id?: string; active_ms?: number;
}, signal: AbortSignal): Promise<LessonAIReply> => (await api.post('/api/learning/lesson-ai', body, { signal })).data;

export type LessonStep = 'diagnostic' | 'practice' | 'recheck';

// Активное время открытого занятия — нарастающим итогом (ВКР-10).
export const sendLessonTime = async (body: { visit_id: string; skill_id: number; step: LessonStep; active_ms: number }) => {
    await api.post('/api/learning/lesson-time', body);
};

export const getPilot = async (): Promise<PilotOverview> => (await api.get('/api/learning/pilot')).data;
