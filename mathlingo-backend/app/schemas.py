import json

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from datetime import datetime
from typing import Annotated, Any, Dict, List, Literal, Optional, Union

# Каталог игр — источник допустимых game_id (см. GameId ниже). Модуль ничего
# не импортирует, поэтому цикла здесь нет.
from app.services.game_catalog import catalog_ids

AdminRole = Literal["superadmin", "content_manager", "teacher"]

# Password bounds (SEC-008). The maximum only stops multi-megabyte inputs from
# being hashed; Argon2id does not truncate, so long passphrases work in full.
PASSWORD_MIN = 8
PASSWORD_MAX = 1024
NewPassword = Annotated[str, Field(min_length=PASSWORD_MIN, max_length=PASSWORD_MAX)]
# Login accepts whatever was set earlier (old accounts may predate the minimum)
# but still bounds the size of what gets hashed.
LoginPassword = Annotated[str, Field(min_length=1, max_length=PASSWORD_MAX)]
Username = Annotated[str, Field(min_length=2, max_length=50, pattern=r"^[^\x00-\x1f<>]+$")]


# Схемы для администратора
class AdminBase(BaseModel):
    username: str
    email: EmailStr


class AdminCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: Username
    email: EmailStr
    password: NewPassword
    # Игнорируется при бутстрапе первого админа (тот всегда становится
    # superadmin). После бутстрапа обязателен — см. register_admin().
    role: Optional[AdminRole] = None


class AdminLogin(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(max_length=320)
    password: LoginPassword


class AdminResponse(AdminBase):
    id: int
    role: AdminRole
    is_active: bool
    created_at: datetime

    class Config:
        from_attributes = True


# Для списков staff-аккаунтов — без token (это не сам вошедший админ, а
# запись в списке, выдавать чужой токен незачем и небезопасно).
class AdminAccountResponse(AdminBase):
    id: int
    role: AdminRole
    is_active: bool
    created_at: datetime
    appearance: Optional[dict] = None

    class Config:
        from_attributes = True


class AuditLogResponse(BaseModel):
    id: int
    actor_admin_id: Optional[int] = None
    actor_role: Optional[str] = None
    method: str
    path: str
    entity_type: Optional[str] = None
    entity_id: Optional[str] = None
    action: Optional[str] = None
    status_code: int
    created_at: datetime

    class Config:
        from_attributes = True


# Базовая схема пользователя
class UserBase(BaseModel):
    username: str
    email: EmailStr


class UserLogin(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(max_length=320)
    password: LoginPassword
    # "Запомнить меня" (R4) — влияет на срок жизни cookie/JWT, см.
    # app/routes/users.py login_user.
    remember_me: bool = False


class UserLoginResponse(BaseModel):
    id: int
    username: str
    email: str
    token: str


# Схема для создания пользователя (входные данные)
class UserCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: Username
    email: EmailStr
    password: NewPassword
    # Самостоятельно можно выбрать только эти две роли; представителя вуза
    # назначает сотрудник.
    role: Literal["student", "teacher"] = "student"


# Схема для ответа пользователю (без пароля)
class UserResponse(UserBase):
    id: int
    is_active: bool
    created_at: datetime
    avatarId: Optional[int] = None
    level: Optional[str] = None
    # Статус профиля репетитора (draft|pending|approved|rejected) или None,
    # если человек репетитором быть не собирался. Заполняется только в списке
    # админки: там нужно видеть, к кому относится очередь заявок.
    tutor_status: Optional[str] = None

    class Config:
        from_attributes = True

        field_customization = {
            "avatar_id": "avatarId"  # Имя в БД: имя в JSON
        }


# Сброс пароля (R4) — см. app/services/password_reset.py
class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetConfirm(BaseModel):
    token: str = Field(min_length=1, max_length=256)
    # Length is checked in the route to keep its specific error message.
    new_password: str = Field(max_length=PASSWORD_MAX)


class UserRegisterResponse(UserResponse):
    token: str


TaskLevel = Literal["basic", "standard", "advanced"]
TaskStatus = Literal["draft", "in_review", "needs_revision", "approved", "published", "archived"]
TaskAnswerType = Literal["single_answer", "multiple_choice"]


# Схема заданий
class TaskBase(BaseModel):
    title: str
    description: Optional[str] = None
    subject: str


class TaskCreate(TaskBase):
    owner_id: Optional[int] = None
    skill_id: Optional[int] = None
    level: TaskLevel = "standard"
    content: Optional[str] = None
    answer_type: TaskAnswerType = "single_answer"
    options: Optional[List[str]] = None
    correct_answer: Optional[str] = None


class TaskUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    subject: Optional[str] = None
    owner_id: Optional[int] = None
    skill_id: Optional[int] = None
    level: Optional[TaskLevel] = None
    content: Optional[str] = None
    answer_type: Optional[TaskAnswerType] = None
    options: Optional[List[str]] = None
    correct_answer: Optional[str] = None


class TaskResponse(TaskBase):
    id: int
    owner_id: Optional[int]
    skill_id: Optional[int] = None
    level: TaskLevel
    status: TaskStatus
    version: int
    source: Literal["manual", "ai"]
    created_by_admin_id: Optional[int] = None
    approved_by_admin_id: Optional[int] = None
    published_at: Optional[datetime] = None
    archived_at: Optional[datetime] = None
    content: Optional[str] = None
    answer_type: TaskAnswerType = "single_answer"
    options: Optional[List[str]] = None
    # correct_answer сознательно ЕСТЬ в admin-схеме (автор должен видеть, что
    # он написал) — но НЕ используется ни в одном student-facing эндпоинте
    # (см. app/routes/gamification.py, там свой облегчённый dict, не эта схема).
    correct_answer: Optional[str] = None

    class Config:
        from_attributes = True


class TaskChangeRequest(BaseModel):
    comment: Optional[str] = None


class TaskBulkActionRequest(BaseModel):
    ids: List[int]
    action: Literal["submit_review", "approve", "request_changes", "publish", "archive"]
    comment: Optional[str] = None


class BulkActionFailure(BaseModel):
    id: int
    detail: str


class TaskBulkActionResult(BaseModel):
    succeeded: List[int]
    failed: List[BulkActionFailure]


class TaskImportRowFailure(BaseModel):
    row: int
    detail: str


class TaskImportResult(BaseModel):
    created: List[int]
    failed: List[TaskImportRowFailure]


class TaskImportRequest(BaseModel):
    rows: List[Dict[str, Any]]


class UserBulkStatusUpdate(BaseModel):
    ids: List[int]
    is_active: bool


class ContentStatusHistoryResponse(BaseModel):
    id: int
    task_id: int
    from_status: Optional[str] = None
    to_status: str
    actor_admin_id: Optional[int] = None
    comment: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True


class MasteryStateResponse(BaseModel):
    skill_id: int
    level: TaskLevel
    confidence: int
    sample_size: int
    factors: Optional[Dict[str, Any]] = None
    updated_at: datetime

    class Config:
        from_attributes = True


# Сводка ученика на Dashboard.tsx (R4) — см. app/services/student_dashboard.py
class StudentActivityStats(BaseModel):
    total_attempts: int
    accuracy_pct: int
    streak_days: int
    # Минуты, а не часы: у обычного ученика в часах выходило «0.1 ч».
    total_time_minutes: int
    total_points: int
    # Игры с внутренним маршрутом живут в user_game_progress, а не в
    # attempts — без этих трёх чисел дашборд не показывал их вовсе.
    games_played: int
    game_levels_done: int
    game_stars: int


class StudentActivityItem(BaseModel):
    id: int
    # task | exam | game | diagnostic — фронтенд по нему решает, показывать
    # «верно/неверно» или звёзды.
    kind: str
    title: str
    topic: str
    icon: Optional[str] = None
    # None у игрового уровня: там результат измеряется звёздами.
    is_correct: Optional[bool] = None
    stars: Optional[int] = None
    time_spent_ms: Optional[int] = None
    created_at: datetime


class StudentTopicProgress(BaseModel):
    skill_id: int
    skill_name: str
    level: TaskLevel
    progress_pct: int
    done: int


class StudentGamesProgress(BaseModel):
    category: str
    games: int
    levels: int
    stars: int
    max_stars: int


class StudentDashboardResponse(BaseModel):
    activity: StudentActivityStats
    recent_activity: List[StudentActivityItem]
    topics_progress: List[StudentTopicProgress]
    games_progress: List[StudentGamesProgress]


# R2 task 4: рекомендация уровня с "причиной" + временный выбор соседнего
class LevelOverrideResponse(BaseModel):
    chosen_level: TaskLevel
    reason: str
    expires_at: datetime

    class Config:
        from_attributes = True


class SkillLevelResponse(BaseModel):
    skill_id: int
    computed_level: Optional[TaskLevel] = None
    confidence: int = 0
    sample_size: int = 0
    factors: Optional[Dict[str, Any]] = None
    override: Optional[LevelOverrideResponse] = None
    effective_level: Optional[TaskLevel] = None


class LevelOverrideRequest(BaseModel):
    chosen_level: TaskLevel


# Схемы AI-конвейера (R2 task 5)
TaskType = Literal["single_answer", "multiple_choice"]
AIOrderStatus = Literal["queued", "processing", "completed", "failed", "cancelled"]
AIItemStatus = Literal["pending", "processing", "ready", "failed_generation", "failed_validation",
                       "failed_answer_check", "failed_duplicate", "cancelled"]


class PromptTemplateCreate(BaseModel):
    name: str
    template_text: str
    task_type: TaskType
    version: int = 1


class PromptTemplateResponse(BaseModel):
    id: int
    name: str
    version: int
    template_text: str
    task_type: TaskType
    created_at: datetime

    class Config:
        from_attributes = True


class AIGenerationOrderCreate(BaseModel):
    subject_id: int
    skill_id: int
    level: TaskLevel = "standard"
    task_type: TaskType
    count: int
    constraints: Optional[Dict[str, Any]] = None
    prompt_template_id: int
    # Content Studio: "gateway" — через AI-шлюз в фоновой очереди; "mock" —
    # прежний синхронный тестовый генератор.
    provider: Literal["mock", "gateway"] = "mock"
    idempotency_key: Optional[str] = Field(None, min_length=8, max_length=64, pattern=r"^[A-Za-z0-9\-_]+$")
    instructions: Optional[str] = Field(None, max_length=1000)


class AIGenerationItemResponse(BaseModel):
    id: int
    index_in_order: int
    status: AIItemStatus
    failure_reason: Optional[str] = None
    draft_json: Optional[Dict[str, Any]] = None
    validation_result: Optional[Dict[str, Any]] = None
    sanitization_result: Optional[Dict[str, Any]] = None
    deterministic_check_result: Optional[Dict[str, Any]] = None
    ai_critic_result: Optional[Dict[str, Any]] = None
    duplicate_check_result: Optional[Dict[str, Any]] = None
    generation_meta: Optional[Dict[str, Any]] = None
    attempts: int = 0
    cancel_requested: bool = False
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    task_id: Optional[int] = None

    class Config:
        from_attributes = True


class AIGenerationOrderResponse(BaseModel):
    id: int
    subject_id: int
    skill_id: int
    level: TaskLevel
    task_type: TaskType
    count: int
    constraints: Optional[Dict[str, Any]] = None
    prompt_template_id: int
    model_version: str
    requested_by_admin_id: Optional[int] = None
    status: AIOrderStatus
    created_at: datetime
    provider: str = "mock"
    finished_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class AIGenerationOrderDetailResponse(AIGenerationOrderResponse):
    items: List[AIGenerationItemResponse] = []


# Квоты (R2 task 6)
class AIQuotaResponse(BaseModel):
    admin_id: int
    period: str
    monthly_limit: int
    used: int

    class Config:
        from_attributes = True


class AIQuotaUpdateRequest(BaseModel):
    monthly_limit: int


# Пост-публикационный мониторинг (R2 task 7)
ContentFlagType = Literal["anomaly", "complaint"]
ContentFlagStatus = Literal["open", "resolved", "dismissed"]


class ContentFlagCreate(BaseModel):
    comment: str


class ContentFlagResponse(BaseModel):
    id: int
    task_id: int
    flag_type: ContentFlagType
    details: Optional[Dict[str, Any]] = None
    status: ContentFlagStatus
    created_by_admin_id: Optional[int] = None
    resolved_by_admin_id: Optional[int] = None
    created_at: datetime
    resolved_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class ContentFlagUpdate(BaseModel):
    status: Literal["resolved", "dismissed"]


class TaskQualityResponse(BaseModel):
    task_id: int
    title: str
    status: str
    sample_size: int
    accuracy: Optional[float] = None
    avg_time_spent_ms: Optional[float] = None
    avg_hints_used: Optional[float] = None
    open_flags: int
    flags: List[ContentFlagResponse] = []


# Схемы диагностики (R2 task 3)
class DiagnosticCreate(BaseModel):
    skill_id: int
    task_ids: List[int]


class DiagnosticUpdate(BaseModel):
    task_ids: Optional[List[int]] = None
    is_active: Optional[bool] = None


class DiagnosticResponse(BaseModel):
    id: int
    skill_id: int
    task_ids: List[int]
    is_active: bool
    created_by_admin_id: Optional[int] = None
    created_at: datetime

    class Config:
        from_attributes = True


# Игровые сценарии (R3 task 2)
GameTemplateKey = Literal["derivfall", "integralbuilder", "mathlab"]
GameScenarioStatus = Literal["draft", "published", "archived"]


class GameScenarioCreate(BaseModel):
    template_key: GameTemplateKey
    config: Dict[str, Any]
    skill_id: Optional[int] = None
    level_range: Optional[List[int]] = None
    availability_from: Optional[datetime] = None
    availability_to: Optional[datetime] = None


class GameScenarioUpdate(BaseModel):
    config: Optional[Dict[str, Any]] = None
    skill_id: Optional[int] = None
    level_range: Optional[List[int]] = None
    availability_from: Optional[datetime] = None
    availability_to: Optional[datetime] = None


class GameScenarioResponse(BaseModel):
    id: int
    template_key: GameTemplateKey
    config: Dict[str, Any]
    status: GameScenarioStatus
    skill_id: Optional[int] = None
    level_range: Optional[List[int]] = None
    availability_from: Optional[datetime] = None
    availability_to: Optional[datetime] = None
    created_by_admin_id: Optional[int] = None
    preview_passed_at: Optional[datetime] = None
    published_at: Optional[datetime] = None
    created_at: datetime
    updated_at: Optional[datetime] = None
    # Встроенный сценарий (контент по умолчанию), см. app/services/builtin_scenarios.py.
    builtin_key: Optional[str] = None

    class Config:
        from_attributes = True


class GameScenarioChecklistItemResponse(BaseModel):
    item_key: str
    checked_by_admin_id: Optional[int] = None
    checked_at: Optional[datetime] = None


# Student-facing (R3 task 3): активный сценарий шаблона — без
# preview/чек-лист/статусных полей, ученику это не нужно и не должно быть
# видно, что за сценарием стоит workflow модерации.
class ActiveGameScenarioResponse(BaseModel):
    id: int
    template_key: GameTemplateKey
    config: Dict[str, Any]
    level_range: Optional[List[int]] = None


# R3 task 6: итог игровой сессии — одна попытка на всю сессию, см.
# app/services/game_attempts.py.
class GameAttemptSubmissionRequest(BaseModel):
    score: int
    max_score: int
    time_spent_ms: Optional[int] = None
    assignment_id: Optional[int] = Field(default=None, ge=1)
    stage_key: Optional[str] = Field(default=None, max_length=64)


class GameAttemptSubmissionResponse(BaseModel):
    is_correct: bool
    assignment: Optional[dict] = None


# Финальный dashboard (R3 task 7) — см. app/services/dashboard.py.
class DashboardActivitySummary(BaseModel):
    window_days: int
    total_attempts: int
    active_users: int
    by_content_type: Dict[str, Dict[str, int]]


class DashboardSkillProgress(BaseModel):
    skill_id: int
    skill_name: str
    student_count: int
    levels: Dict[str, int]
    avg_confidence: float


class DashboardGameCompletion(BaseModel):
    template_key: str
    sessions: int
    pass_rate: Optional[float] = None
    avg_time_spent_ms: Optional[int] = None


class DashboardAiQuality(BaseModel):
    published_ai_tasks: int
    open_anomaly_flags: int
    open_complaint_flags: int


class DashboardReviewQueue(BaseModel):
    tasks_in_review: int
    ai_items_pending: int


class DashboardAdminAction(BaseModel):
    id: int
    actor_username: Optional[str] = None
    actor_role: Optional[str] = None
    method: str
    path: str
    action: Optional[str] = None
    status_code: int
    created_at: datetime


class DashboardOverviewResponse(BaseModel):
    activity: DashboardActivitySummary
    skill_progress: List[DashboardSkillProgress]
    game_completion: List[DashboardGameCompletion]
    ai_quality: DashboardAiQuality
    review_queue: DashboardReviewQueue
    publish_errors: Dict[str, int]
    # None (а не []) для teacher — см. R3 §5: "частично, без раздела
    # действий администраторов".
    admin_actions: Optional[List[DashboardAdminAction]] = None


# Student-facing: то же самое, что задание в task-groups/data — без
# correct_answer.
class DiagnosticTaskView(BaseModel):
    id: int
    title: str
    content: str
    options: Optional[List[str]] = None
    answer_type: TaskAnswerType


class DiagnosticView(BaseModel):
    id: int
    skill_id: int
    tasks: List[DiagnosticTaskView]


class DiagnosticAnswerItem(BaseModel):
    task_id: int
    answer: str
    time_spent_ms: Optional[int] = None
    hints_used: int = 0


class DiagnosticSubmitRequest(BaseModel):
    answers: List[DiagnosticAnswerItem]


class DiagnosticSubmitResult(BaseModel):
    task_id: int
    is_correct: bool


class DiagnosticSubmitResponse(BaseModel):
    results: List[DiagnosticSubmitResult]
    correct_count: int
    total_count: int
    mastery: MasteryStateResponse


# Схемы для разделов математики
class SubjectBase(BaseModel):
    name: str
    code: str
    description: Optional[str] = None
    order: Optional[int] = None
    icon: Optional[str] = None


class SubjectCreate(SubjectBase):
    pass

class SubjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    order: Optional[int] = None
    icon: Optional[str] = None
    is_active: Optional[bool] = None


class SubjectResponse(SubjectBase):
    id: int
    is_active: bool
    created_at: datetime
    tasks_count: Optional[int] = None

    class Config:
        from_attributes = True


# Схемы для тем (Skill) внутри раздела
class SkillBase(BaseModel):
    name: str
    code: str
    order: Optional[int] = 0


class SkillCreate(SkillBase):
    subject_id: int


class SkillUpdate(BaseModel):
    name: Optional[str] = None
    code: Optional[str] = None
    order: Optional[int] = None
    is_active: Optional[bool] = None


class SkillResponse(SkillBase):
    id: int
    subject_id: int
    is_active: bool
    created_at: datetime

    class Config:
        from_attributes = True


class AchievementBase(BaseModel):
    name: str
    description: str
    icon_url: str
    unlock_condition: str  # JSON строка с условиями


class AchievementCreate(AchievementBase):
    pass


class AchievementResponse(AchievementBase):
    id: int

    class Config:
        from_attributes = True


# Схемы для карты приключений
class AdventureMapBase(BaseModel):
    name: str
    description: Optional[str] = None
    background_image: Optional[str] = None
    subject_id: int


class AdventureMapCreate(AdventureMapBase):
    pass


class AdventureMapResponse(AdventureMapBase):
    id: int

    class Config:
        from_attributes = True


# Схемы для локаций
class LocationBase(BaseModel):
    name: str
    description: Optional[str] = None
    position_x: int
    position_y: int
    icon_url: Optional[str] = None
    unlocked_by_location_id: Optional[int] = None
    adventure_map_id: int


class LocationCreate(LocationBase):
    pass


class LocationResponse(LocationBase):
    id: int

    class Config:
        from_attributes = True


# Схемы для групп заданий
class TaskGroupBase(BaseModel):
    name: str
    description: Optional[str] = None
    location_id: int
    difficulty: Optional[int] = 1
    reward_points: Optional[int] = 10


class TaskGroupCreate(TaskGroupBase):
    pass


class TaskGroupResponse(TaskGroupBase):
    id: int

    class Config:
        from_attributes = True


# Схемы для прогресса пользователя
class UserProgressBase(BaseModel):
    user_id: int
    current_level: Optional[int] = 1
    total_points: Optional[int] = 0
    completed_locations: Optional[str] = "[]"
    unlocked_achievements: Optional[str] = "[]"


class UserProgressCreate(UserProgressBase):
    pass


class UserProgressResponse(UserProgressBase):
    id: int

    class Config:
        from_attributes = True


# Схемы для отправки ответов на задания
class TaskSubmissionRequest(BaseModel):
    task_id: int
    answer: str
    time_spent_ms: Optional[int] = None
    hints_used: int = 0


class TaskSubmissionResponse(BaseModel):
    isCorrect: bool
    points: Optional[int] = 0
    feedback: Optional[str] = None


# ---------------------------------------------------------------------------
# Мини-игры: телеметрия, прогресс, конфиг уровней.
# game_id ограничен известными играми на уровне схемы — неизвестная игра
# отбрасывается 422 до похода в БД.
# ---------------------------------------------------------------------------

# Список берём из каталога, а не переписываем руками: каталог и так объявлен
# единственным источником правды об играх, а раздвоение уже стоило бы дорого —
# игра из каталога запускалась бы, но её прогресс отлетал бы по 422.
GameId = Literal[catalog_ids()]  # type: ignore[valid-type]

# Потолок на размер батча событий — офлайн-очередь (Фаза 7) может накопить
# много, но один запрос не должен превращаться в неограниченную вставку.
MAX_EVENTS_PER_BATCH = 200


class GameEventIn(BaseModel):
    event_type: str = Field(min_length=1, max_length=64)
    payload: Optional[Dict[str, Any]] = None
    # Время события на клиенте (для порядка в офлайн-очереди, см. модель).
    client_ts: Optional[datetime] = None


class GameEventsBatchRequest(BaseModel):
    game_id: GameId
    # Нет session_id -> сервер откроет новую сессию и вернёт её id.
    session_id: Optional[int] = None
    events: List[GameEventIn] = Field(min_length=1, max_length=MAX_EVENTS_PER_BATCH)
    end_session: bool = False


class GameEventsBatchResponse(BaseModel):
    session_id: int
    accepted: int


class GameProgressUpsertRequest(BaseModel):
    game_id: GameId
    level_id: str = Field(min_length=1, max_length=64)
    stars: int = Field(ge=0, le=3)
    # Ходы (игра A) / итерации (игра B), меньше = лучше. None допустимо, если
    # уровень «пройден», но метрика неприменима.
    metric: Optional[int] = Field(default=None, ge=0)
    # Игра открыта из назначения (docs/LEARNING_ARCHITECTURE.md): результат
    # засчитывается в это назначение. Без него — самостоятельная практика.
    assignment_id: Optional[int] = Field(default=None, ge=1)
    stage_key: Optional[str] = Field(default=None, max_length=64)


class GameProgressResponse(BaseModel):
    game_id: str
    level_id: str
    best_stars: int
    best_metric: Optional[int] = None
    completed_at: Optional[datetime] = None
    # Итог записи в назначение (если assignment_id передан): {"recorded": bool, ...}.
    assignment: Optional[dict] = None

    class Config:
        from_attributes = True


# Потолок на размер сохранения. Формат state задаёт клиент игры, и бэкенд его
# не разбирает — значит единственная доступная защита от «сохранения» на
# мегабайты — это размер сериализованного JSON.
MAX_GAME_STATE_BYTES = 32 * 1024


class GameStateSaveRequest(BaseModel):
    state: Dict[str, Any]

    @field_validator("state")
    @classmethod
    def not_too_large(cls, value: Dict[str, Any]) -> Dict[str, Any]:
        size = len(json.dumps(value, ensure_ascii=False).encode("utf-8"))
        if size > MAX_GAME_STATE_BYTES:
            raise ValueError(f"Сохранение слишком большое: {size} байт (максимум {MAX_GAME_STATE_BYTES})")
        return value


class GameStateResponse(BaseModel):
    game_id: str
    # None = сохранения ещё нет (первый заход). Клиент в этом случае начинает
    # новую игру, а не показывает ошибку.
    state: Optional[Dict[str, Any]] = None
    updated_at: Optional[datetime] = None
    # Текущее время СЕРВЕРА. Idle-начисление клиент считает как
    # server_time - updated_at, а не по своим часам: иначе перевод
    # системного времени вперёд начислял бы ресурс за несуществующий оффлайн.
    server_time: datetime


class GameLevelConfig(BaseModel):
    """Один уровень в конфиге игры (Фаза 0 — мок; позже из GameScenario)."""
    level_id: str
    title: str
    difficulty: int
    # Специфичные для игры параметры уровня (матрица, бюджет итераций и т.п.).
    params: Dict[str, Any] = {}


class GameLevelsResponse(BaseModel):
    game_id: str
    levels: List[GameLevelConfig]


# --- Аналитика вовлечённости (Фаза 5) ---

class GameLevelEngagement(BaseModel):
    """Воронка и качество прохождения одного уровня."""
    level_id: str
    starts: int
    completes: int
    abandons: int
    completion_rate: Optional[float] = None  # completes / starts
    avg_stars: Optional[float] = None
    avg_metric: Optional[float] = None        # ср. ходов (A) или тиков (B)


class GameEngagementStats(BaseModel):
    """Сводка вовлечённости по одной игре за окно наблюдения."""
    game_id: str
    # Название из каталога — чтобы админка не держала свой словарь названий,
    # который отстаёт от каталога на каждую новую игру.
    title: Optional[str] = None
    players: int
    sessions_total: int
    sessions_completed: int   # сессий с ≥1 level_complete
    sessions_abandoned: int   # явный level_abandon без завершения
    sessions_open: int        # ушли, не закрыв сессию (ended_at IS NULL)
    avg_session_seconds: Optional[float] = None
    level_starts: int
    level_completes: int
    completion_rate: Optional[float] = None
    avg_stars: Optional[float] = None
    three_star_share: Optional[float] = None   # доля заходов на 3★
    levels_mastered: int                       # (user,level) с 3★
    players_with_mastery: int
    per_level: List[GameLevelEngagement]


class GamesAnalyticsResponse(BaseModel):
    since: Optional[datetime] = None  # None = за всё время
    games: List[GameEngagementStats]


# --- Диагностический квиз до/после (Фаза 6) ---

class AssessmentQuestion(BaseModel):
    """Вопрос без правильного ответа — то, что видит студент."""
    id: str
    concept: str  # inverse | eigen
    prompt: str
    options: List[str]


class AssessmentQuizResponse(BaseModel):
    quiz_type: str  # pre | post
    max_score: int
    already_taken: bool
    questions: List[AssessmentQuestion]


class AssessmentStatusResponse(BaseModel):
    pre_taken: bool
    post_taken: bool
    max_score: int


class AssessmentSubmitRequest(BaseModel):
    # question_id -> индекс выбранного варианта.
    answers: Dict[str, int]


class AssessmentResultResponse(BaseModel):
    quiz_type: str
    score: int
    max_score: int
    primary_game: Optional[str] = None
    taken_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class LearningDeltaByGame(BaseModel):
    primary_game: str
    # None для бакета «—» (играл во всё поровну или не играл вовсе).
    title: Optional[str] = None
    paired_users: int
    avg_pre: Optional[float] = None
    avg_post: Optional[float] = None
    avg_delta: Optional[float] = None


class LearningAnalyticsResponse(BaseModel):
    max_score: int
    pre_count: int
    post_count: int
    paired_users: int          # сдали и pre, и post
    avg_pre: Optional[float] = None
    avg_post: Optional[float] = None
    avg_delta: Optional[float] = None
    by_game: List[LearningDeltaByGame]


# --- Учебный уровень и единый каталог игр ---

class UserLevelUpdate(BaseModel):
    level: Optional[str] = None  # school | student | advanced | None (сброс)


class GameLaunch(BaseModel):
    # kind="internal" -> внутренний маршрут /games/{id};
    # kind="subject"  -> тематическая игра через /subject/{id}/game/{game_id}.
    kind: str
    subject_hint: Optional[str] = None


class GameCatalogEntry(BaseModel):
    id: str
    title: str
    description: str
    icon: str
    category: str
    levels: List[str]     # для каких учебных уровней уместна игра
    launch: GameLaunch


class GameCatalogResponse(BaseModel):
    entries: List[GameCatalogEntry]


# --- Рейтинг и лидерборды ---

class LeaderboardEntry(BaseModel):
    rank: int
    user_id: int
    username: str
    stars: int              # рейтинг = сумма звёзд по уровням
    levels_completed: int


class LeaderboardResponse(BaseModel):
    game_id: Optional[str] = None   # None = сводный рейтинг по всем играм
    entries: List[LeaderboardEntry]
    me: Optional[LeaderboardEntry] = None  # позиция текущего игрока (может быть вне топа)


# --- Банк заданий ЕГЭ/ОГЭ ---

class ExamTaskPublic(BaseModel):
    """Условие задания для студента — без ответа и разбора (их сервер отдаёт
    только после проверки)."""
    id: int
    exam: str
    track: Optional[str] = None
    task_number: Optional[int] = None
    topic: Optional[str] = None
    difficulty: int
    statement: str
    answer_type: str
    choices: Optional[Any] = None

    class Config:
        from_attributes = True


class ExamTaskList(BaseModel):
    items: List[ExamTaskPublic]
    total: int
    limit: int
    offset: int


class ExamTopicFacet(BaseModel):
    exam: str
    track: Optional[str] = None
    topic: Optional[str] = None
    task_number: Optional[int] = None
    count: int


class ExamBankStats(BaseModel):
    total: int
    by_exam: Dict[str, int]
    by_source: Dict[str, int]
    topics: List[ExamTopicFacet]


class ExamImportResult(BaseModel):
    imported: int   # новых вставлено
    updated: int    # обновлено по external_id
    skipped: int    # пропущено (битые строки)
    total: int


class ExamGenerateRequest(BaseModel):
    exam: Optional[str] = None       # oge | ege | None (все)
    track: Optional[str] = None      # base | profile | None
    count: int = Field(default=20, ge=1, le=500)
    topics: Optional[List[str]] = None
    seed: Optional[int] = None


class ExamGenerateResult(BaseModel):
    created: int
    duplicates: int
    requested: int


class ExamAttemptRequest(BaseModel):
    task_id: int
    answer: str
    time_spent_ms: Optional[int] = Field(default=None, ge=0)
    # Сколько подсказок Чубзика ученик открыл до ответа (Attempt.hints_used).
    # Только статистика качества контента; на результат и очки не влияет.
    hints_used: int = Field(default=0, ge=0, le=20)


class ExamHintRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    level: int = Field(ge=1, le=4)
    # Чубзик 3.0: контекст для AI-пояснения. Свободного текста ученика нет —
    # только последний ответ (фильтруется до цифр/знаков, ≤60 символов).
    # Поля AI-контекста не должны ломать основную подсказку: неверные значения
    # приводятся к допустимым, а не отклоняются (422 лишил бы ученика подсказки).
    attempts: int = 0
    last_answer: Optional[str] = None
    locale: str = "ru"

    @field_validator("attempts", mode="before")
    @classmethod
    def _clamp_attempts(cls, v):
        try:
            return max(0, min(100, int(v)))
        except (TypeError, ValueError):
            return 0

    @field_validator("last_answer", mode="before")
    @classmethod
    def _cut_answer(cls, v):
        return str(v)[:120] if v is not None else None

    @field_validator("locale", mode="before")
    @classmethod
    def _known_locale(cls, v):
        return v if v in ("ru", "en", "de", "zh-Hans") else "ru"


class ExamHintResponse(BaseModel):
    """Подсказка без ответа: ключ перевода и числа из условия."""
    task_id: int
    level: int
    max_level: int
    category: str
    key: str
    params: Dict[str, Union[int, str]] = {}
    animation: str
    has_more: bool
    # AI-пояснение (если включено). Детерминированная подсказка выше — всегда
    # есть и остаётся запасным вариантом. ai_status: ok | disabled | off |
    # unavailable | limit | filtered.
    mode: str = "deterministic"
    ai_status: str = "disabled"
    ai_text: Optional[str] = None
    ai_is_test: bool = False


class ExamAttemptResult(BaseModel):
    """Ответ и разбор отдаются только здесь — после того, как студент ответил."""
    correct: bool
    correct_answer: str
    solution: Optional[str] = None


class ExamProgressItem(BaseModel):
    task_number: Optional[int] = None
    topic: Optional[str] = None
    total: int          # заданий в банке по этому номеру
    solved: int         # из них решено (разных)
    attempts: int
    correct: int
    accuracy: Optional[float] = None
    mastered: bool


class ExamProgress(BaseModel):
    exam: Optional[str] = None
    track: Optional[str] = None
    total_tasks: int
    solved_tasks: int
    attempts: int
    correct: int
    accuracy: Optional[float] = None
    mastered_numbers: int
    items: List[ExamProgressItem]