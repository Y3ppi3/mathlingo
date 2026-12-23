from sqlalchemy import Column, Integer, String, Boolean, ForeignKey, DateTime, UniqueConstraint, JSON, Numeric, Date, Text, Index
from sqlalchemy import false as sa_false
from sqlalchemy.orm import relationship
from datetime import datetime

from app.database import Base


# Модель администратора
class Admin(Base):
    __tablename__ = "admins"

    # superadmin | content_manager | teacher — см. require_role() в app/auth.py.
    # Без Python-level default: роль должна назначаться явно в коде создания
    # админа, а не подставляться молча.
    ROLES = ("superadmin", "content_manager", "teacher")

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True, nullable=False)
    email = Column(String, unique=True, index=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    role = Column(String, nullable=False)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    # Tokens issued before this moment are rejected (password change/reset,
    # forced logout). NULL means no invalidation has happened yet.
    token_valid_after = Column(DateTime, nullable=True)
    # Оформление админки этого сотрудника (app/appearance.py); NULL — не выбиралось.
    appearance = Column(JSON, nullable=True)


# Модель обычного пользователя
class User(Base):
    __tablename__ = "users"

    # Учебный уровень (трек): задаёт, какие игры показывать в каталоге. NULL —
    # ученик ещё не выбрал (спросим при первом заходе в игры). Ученик ставит
    # сам, админ может переопределить.
    LEVELS = ("school", "student", "advanced")
    # Языки интерфейса — тот же список, что src/i18n/locales.ts на фронтенде.
    LOCALES = ("ru", "en", "de", "zh-Hans")
    # Внешний вид Чубзика — те же id, что src/components/mascot/catalog.ts.
    MASCOT_PALETTES = ("classic", "ginger", "dark", "lavender", "rose", "ocean", "mint", "golden", "monochrome")
    MASCOT_STYLES = ("classic", "emo", "developer", "scientist", "student", "gamer", "space", "cozy")

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True, nullable=False)
    email = Column(String, unique=True, index=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    is_active = Column(Boolean, default=True)
    avatar_id = Column(Integer, nullable=True)
    level = Column(String, nullable=True)
    # Язык интерфейса (LOCALES); NULL — не выбирался.
    locale = Column(String(16), nullable=True)
    # Внешний вид Чубзика. NULL — по умолчанию (classic / classic / анимации включены).
    mascot_palette = Column(String(24), nullable=True)
    mascot_style = Column(String(24), nullable=True)
    mascot_animations = Column(Boolean, nullable=True)
    # Оформление интерфейса (app/appearance.py); NULL — не выбиралось.
    appearance = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    # See Admin.token_valid_after.
    token_valid_after = Column(DateTime, nullable=True)

    # Связь с заданиями
    tasks = relationship("Task", back_populates="owner")


class Achievement(Base):
    __tablename__ = "achievements"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    description = Column(String, nullable=False)
    icon_url = Column(String, nullable=False)
    unlock_condition = Column(String, nullable=False)  # JSON строка с условиями


class AdventureMap(Base):
    __tablename__ = "adventure_maps"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    description = Column(String)
    background_image = Column(String)
    subject_id = Column(Integer, ForeignKey("subjects.id"))


class MapLocation(Base):
    __tablename__ = "map_locations"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    description = Column(String)
    position_x = Column(Integer, nullable=False)
    position_y = Column(Integer, nullable=False)
    icon_url = Column(String)
    unlocked_by_location_id = Column(Integer, ForeignKey("map_locations.id"), nullable=True)
    adventure_map_id = Column(Integer, ForeignKey("adventure_maps.id"))


class TaskGroup(Base):
    __tablename__ = "task_groups"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    description = Column(String)
    location_id = Column(Integer, ForeignKey("map_locations.id"))
    difficulty = Column(Integer, default=1)
    reward_points = Column(Integer, default=10)


# Модель задания
class Task(Base):
    __tablename__ = "tasks"

    LEVELS = ("basic", "standard", "advanced")
    # draft -> in_review -> approved -> published; in_review/approved могут
    # уйти в needs_revision и вернуться в in_review. archived — терминальный
    # статус, заменяет удаление. См. docs/roadmap/product-technical-plan.md
    # (R1, §1.2) и require_role() в app/auth.py для прав на переходы.
    STATUSES = ("draft", "in_review", "needs_revision", "approved", "published", "archived")
    SOURCES = ("manual", "ai")
    # R2 AI-generation decisions: "первый набор типов — с одним ответом и
    # multiple choice". single_answer сравнивается как строка (case/пробелы
    # игнорируются); настоящая математическая эквивалентность — отдельный
    # detereministic-checker в AI-конвейере, не эта проверка.
    ANSWER_TYPES = ("single_answer", "multiple_choice")
    # description с этим началом — объяснение для ученика: submit-answer вернёт
    # его после ответа. Прочие описания остаются служебными.
    EXPLANATION_PREFIX = "Объяснение: "

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String, index=True, nullable=False)
    description = Column(String, nullable=True)
    subject = Column(String, nullable=False)  # Оставляем для обратной совместимости
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=True)  # Новое поле
    skill_id = Column(Integer, ForeignKey("skills.id"), nullable=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=True)

    # Связи
    owner = relationship("User", back_populates="tasks")
    subject_ref = relationship("Subject", back_populates="tasks")
    skill = relationship("Skill")
    created_by_admin = relationship("Admin", foreign_keys="Task.created_by_admin_id")
    approved_by_admin = relationship("Admin", foreign_keys="Task.approved_by_admin_id")
    task_group_id = Column(Integer, ForeignKey("task_groups.id"), nullable=True)
    reward_points = Column(Integer, default=5)
    # Числовая сложность для игровых механик (напр. DerivFall) — самостоятельная
    # шкала, НЕ то же самое, что content-level ниже; не путать и не сливать.
    difficulty_level = Column(Integer, default=1)
    estimated_time_seconds = Column(Integer, default=60)

    # Контентная модель (R1): уровень темы, статус публикации, версия и
    # источник. Дефолты — Python-side (в отличие от Admin.role): здесь
    # неявный дефолт безопасен, это метаданные рабочего процесса, а не права.
    level = Column(String, nullable=False, default="standard")
    status = Column(String, nullable=False, default="draft")
    version = Column(Integer, nullable=False, default=1)
    source = Column(String, nullable=False, default="manual")
    created_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    approved_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    published_at = Column(DateTime, nullable=True)
    archived_at = Column(DateTime, nullable=True)

    # Само содержимое вопроса (R2 task 1 prerequisite) — до этого в Task не
    # было ничего для реальной проверки ответа ученика, хотя student-facing
    # TaskSolver.tsx уже ожидал ровно эти поля (content/options/answer_type).
    # correct_answer НИКОГДА не должен попадать в student-facing ответ
    # (см. app/routes/gamification.py) — только в admin-эндпоинты.
    content = Column(String, nullable=True)
    answer_type = Column(String, nullable=False, default="single_answer")
    options = Column(JSON, nullable=True)  # только для multiple_choice
    correct_answer = Column(String, nullable=True)  # multiple_choice: индекс варианта строкой


class Attempt(Base):
    """
    R2 task 1: центральная таблица попыток — от неё зависят диагностика и
    mastery_state. content_type/content_id — generic-ссылка (сейчас только
    "task", в R3 добавится "game" на ту же таблицу), не строгий FK, т.к.
    content_type определяет, на какую таблицу смотрит content_id. source
    разделяет обычные попытки от игровых — при пересчёте mastery игровые
    учитываются только агрегированно, не 1:1 с обычной попыткой (см.
    docs/roadmap/product-technical-plan.md, R2 §2).
    """
    __tablename__ = "attempts"

    # "exam" — попытки тренажёра ЕГЭ/ОГЭ, content_id смотрит на exam_tasks
    # (Ф3, app/services/exam_trainer.py).
    CONTENT_TYPES = ("task", "diagnostic", "game", "exam")
    SOURCES = ("manual", "game")

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    content_type = Column(String, nullable=False, default="task")
    content_id = Column(Integer, nullable=False)
    skill_id = Column(Integer, ForeignKey("skills.id"), nullable=True)
    is_correct = Column(Boolean, nullable=False)
    time_spent_ms = Column(Integer, nullable=True)
    hints_used = Column(Integer, nullable=False, default=0)
    source = Column(String, nullable=False, default="manual")
    created_at = Column(DateTime, default=datetime.utcnow)
    # Задание, на которое отвечали, когда content_id указывает не на него
    # (диагностика). У строк до этой колонки пусто: связи для них нет.
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True, index=True)
    # Повторный ответ на задание с объяснением: разбор уже показан, поэтому в
    # освоение такая попытка не идёт. Ставит только сервер.
    after_explanation = Column(Boolean, nullable=False, default=False, server_default=sa_false())

    user = relationship("User")
    skill = relationship("Skill")


class MasteryState(Base):
    """
    R2 task 2: один пересчитанный уровень освоения на (user, skill). Пишется
    сервисом app/services/mastery.py — не вручную из роутов. factors хранит
    сырые сигналы (accuracy/avg_time_ratio/hints_rate), из которых считается
    level — это и есть "причина рекомендации", которую увидит ученик (R2
    task 4 строит UI поверх этого поля, здесь только данные).
    """
    __tablename__ = "mastery_state"
    __table_args__ = (
        UniqueConstraint("user_id", "skill_id", name="uq_mastery_state_user_id_skill_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    skill_id = Column(Integer, ForeignKey("skills.id"), nullable=False)
    level = Column(String, nullable=False)
    confidence = Column(Integer, nullable=False, default=0)  # 0..100, см. app/services/mastery.py
    sample_size = Column(Integer, nullable=False, default=0)
    factors = Column(JSON, nullable=True)
    window_from = Column(DateTime, nullable=True)
    window_to = Column(DateTime, nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    user = relationship("User")
    skill = relationship("Skill")


class Diagnostic(Base):
    """
    R2 task 3: куратор собирает набор УЖЕ опубликованных заданий темы в один
    диагностический тест — не отдельный тип контента, ревью на самих
    заданиях уже пройдено. task_ids — JSON-список id (не M2M-таблица: набор
    маленький, порядок важен, отдельная таблица связи была бы overkill).
    is_active вместо статус-workflow — как у Subject/Skill, без draft/review
    (эта простота отличает Diagnostic от Task, тут разница осознанная).
    """
    __tablename__ = "diagnostics"

    id = Column(Integer, primary_key=True, index=True)
    skill_id = Column(Integer, ForeignKey("skills.id"), nullable=False)
    task_ids = Column(JSON, nullable=False)
    is_active = Column(Boolean, nullable=False, default=True)
    created_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    skill = relationship("Skill")


class LevelOverride(Base):
    """
    R2 task 4: ученик временно выбирает СОСЕДНИЙ (не любой) уровень
    относительно computed mastery_state.level — проверка соседства и срок
    действия считаются в app/services/mastery.py, не здесь. Один активный
    override на (user, skill) — новый вызов апсертит старый, а не плодит
    историю (история переходов тут не нужна, в отличие от Task/ContentStatusHistory).
    """
    __tablename__ = "level_overrides"
    __table_args__ = (
        UniqueConstraint("user_id", "skill_id", name="uq_level_overrides_user_id_skill_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    skill_id = Column(Integer, ForeignKey("skills.id"), nullable=False)
    chosen_level = Column(String, nullable=False)
    reason = Column(String, nullable=False, default="manual")
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User")
    skill = relationship("Skill")


class PromptTemplate(Base):
    """
    R2 task 5: именованный шаблон промпта для AI-заказов. version — по
    названию + версии можно проследить, каким именно шаблоном сгенерирован
    конкретный AIGenerationItem (см. requested_by/prompt_template_id ниже) —
    требование "хранить... prompt template, версию модели" из решений.
    """
    __tablename__ = "prompt_templates"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    version = Column(Integer, nullable=False, default=1)
    template_text = Column(String, nullable=False)
    task_type = Column(String, nullable=False)  # single_answer | multiple_choice
    created_at = Column(DateTime, default=datetime.utcnow)


class AIGenerationOrder(Base):
    """
    R2 task 5: пакетный заказ на AI-генерацию. Выбор провайдера не принят
    (decision gate, см. docs/roadmap/product-technical-plan.md R2 §7) —
    model_version здесь всегда указывает на MockAIProvider
    (app/services/ai_provider.py), пока решение не закрыто. Обработка
    заказа — синхронная (см. app/services/ai_pipeline.py); очереди задач
    в проекте нет, при реальном провайдере и больших count это надо будет
    вынести в фон — сознательно не делаю этого сейчас.
    """
    __tablename__ = "ai_generation_orders"

    STATUSES = ("queued", "processing", "completed", "failed", "cancelled")

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False)
    skill_id = Column(Integer, ForeignKey("skills.id"), nullable=False)
    level = Column(String, nullable=False, default="standard")
    task_type = Column(String, nullable=False)  # single_answer | multiple_choice
    count = Column(Integer, nullable=False)
    constraints = Column(JSON, nullable=True)
    prompt_template_id = Column(Integer, ForeignKey("prompt_templates.id"), nullable=False)
    model_version = Column(String, nullable=False, default="mock-v1")
    requested_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    status = Column(String, nullable=False, default="queued")
    created_at = Column(DateTime, default=datetime.utcnow)
    # Content Studio (docs/AI_CONTENT_STUDIO.md): provider mock|gateway;
    # заказы через шлюз обрабатывает фоновый воркер (python -m app.worker).
    provider = Column(String(16), nullable=False, default="mock", server_default="mock")
    idempotency_key = Column(String(64), nullable=True, unique=True)
    instructions = Column(Text, nullable=True)
    finished_at = Column(DateTime, nullable=True)

    subject = relationship("Subject")
    skill = relationship("Skill")
    prompt_template = relationship("PromptTemplate")
    requested_by = relationship("Admin")
    items = relationship("AIGenerationItem", back_populates="order", order_by="AIGenerationItem.index_in_order")


class AIGenerationItem(Base):
    """
    Одно сгенерированное задание внутри заказа — трассировка по каждой
    стадии конвейера отдельно (validation/sanitization/deterministic
    check/critic), не одним булевым "прошло/не прошло". task_id
    заполняется, ТОЛЬКО когда все автоматические стадии пройдены и создан
    черновик Task(source="ai", status="draft") — дальше этот Task живёт по
    ОБЫЧНОМУ R1 workflow (submit_review/approve/publish), отдельного
    "review UI" для AI не строится, это и есть "используются наравне
    с ручными" из решений. AI НИКОГДА не публикует сам — до draft доводит
    только автоматика, дальше только человек.
    """
    __tablename__ = "ai_generation_items"

    STATUSES = ("pending", "processing", "ready", "failed_generation", "failed_validation",
                "failed_answer_check", "failed_duplicate", "cancelled")
    MAX_ATTEMPTS = 3

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(Integer, ForeignKey("ai_generation_orders.id"), nullable=False)
    index_in_order = Column(Integer, nullable=False)
    status = Column(String, nullable=False, default="pending", index=True)
    failure_reason = Column(String, nullable=True)
    draft_json = Column(JSON, nullable=True)
    validation_result = Column(JSON, nullable=True)
    sanitization_result = Column(JSON, nullable=True)
    deterministic_check_result = Column(JSON, nullable=True)
    ai_critic_result = Column(JSON, nullable=True)
    # ondelete=SET NULL (R4): жёсткое удаление задания не должно ронять
    # удаление ошибкой FK — история AI-генерации (draft/validation/critic)
    # ценна сама по себе и переживает удаление итогового Task.
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    # Очередь: захват воркером через условный UPDATE; истёкшая аренда —
    # задание снова доступно (воркер упал посреди обработки).
    attempts = Column(Integer, nullable=False, default=0, server_default="0")
    locked_until = Column(DateTime, nullable=True)
    duplicate_check_result = Column(JSON, nullable=True)
    generation_meta = Column(JSON, nullable=True)  # модель, токены, стоимость, is_test — без текста промпта
    # Отмена: pending отменяется сразу; для processing ставится флаг, воркер
    # проверяет его между шагами (запрос, уже ушедший провайдеру, не прерывается).
    cancel_requested = Column(Boolean, nullable=False, default=False, server_default=sa_false())
    locked_by = Column(String(120), nullable=True)  # id воркера, захватившего задание
    started_at = Column(DateTime, nullable=True)
    finished_at = Column(DateTime, nullable=True)

    order = relationship("AIGenerationOrder", back_populates="items")
    task = relationship("Task")


class AIQuota(Base):
    """
    R2 task 6: месячная квота на AI-генерацию, одна строка на админа.
    period — "YYYY-MM" текущего отслеживаемого месяца; при обращении в
    новом месяце app/services/ai_quota.py сам сбрасывает used и сдвигает
    period, отдельного cron/job для сброса нет. Списывается по количеству
    ЗАПРОШЕННЫХ item'ов заказа (order.count), а не по успешно
    сгенерированным — вызов провайдера произошёл независимо от того, прошёл
    ли черновик валидацию (см. app/services/ai_pipeline.py).
    """
    __tablename__ = "ai_quotas"

    id = Column(Integer, primary_key=True, index=True)
    admin_id = Column(Integer, ForeignKey("admins.id"), nullable=False, unique=True)
    period = Column(String, nullable=False)
    monthly_limit = Column(Integer, nullable=False)
    used = Column(Integer, nullable=False, default=0)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    admin = relationship("Admin")


class AdminMFA(Base):
    """
    TOTP-фактор сотрудника (docs/ADMIN_MFA.md). Секрет хранится зашифрованным
    (AES-GCM, связка AI_SECRETS_KEYS, отдельный AAD «admin_mfa:<id>:totp»), коды
    восстановления — только хэши Argon2. enabled_at = NULL — привязка начата, но
    не подтверждена кодом (вход не требует второго фактора).
    """
    __tablename__ = "admin_mfa"

    id = Column(Integer, primary_key=True)
    admin_id = Column(Integer, ForeignKey("admins.id", ondelete="CASCADE"), nullable=False, unique=True)
    secret_enc = Column(String(400), nullable=False)
    enabled_at = Column(DateTime, nullable=True)
    last_step = Column(Integer, nullable=False, default=0, server_default="0")  # защита от повтора кода
    recovery_hashes = Column(JSON, nullable=False, default=list)
    recovery_version = Column(Integer, nullable=False, default=0, server_default="0")  # условный UPDATE (json без «=»)
    recovery_generated_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class AuditLog(Base):
    """
    Пишется автоматически мидлварью audit_logging в main.py для КАЖДОГО
    мутирующего запроса под /admin (POST/PUT/PATCH/DELETE), успешного или
    нет — покрытие не зависит от того, вспомнил ли автор нового эндпоинта
    вызвать логирование вручную. entity_type/entity_id/action — best-effort
    разбор пути (/admin/tasks/42/publish -> tasks/42/publish), не путать с
    полноценной семантической классификацией.
    """
    __tablename__ = "audit_log"

    id = Column(Integer, primary_key=True, index=True)
    actor_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    actor_role = Column(String, nullable=True)
    method = Column(String, nullable=False)
    path = Column(String, nullable=False)
    entity_type = Column(String, nullable=True)
    entity_id = Column(String, nullable=True)
    action = Column(String, nullable=True)
    status_code = Column(Integer, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    actor_admin = relationship("Admin")


class ContentStatusHistory(Base):
    __tablename__ = "content_status_history"

    id = Column(Integer, primary_key=True, index=True)
    # ondelete=CASCADE (R4): история переходов статуса не имеет смысла без
    # самого задания — раньше DELETE /admin/tasks/{id} падал 500 (FK
    # violation) для любого задания, прошедшего хоть один переход статуса.
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False)
    from_status = Column(String, nullable=True)
    to_status = Column(String, nullable=False)
    actor_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    comment = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    task = relationship("Task")
    actor_admin = relationship("Admin")


class GameScenario(Base):
    """
    R3 task 2: сценарий игрового шаблона, настраиваемый content_manager'ом
    без кода. config хранит провалидированный (см. app/services/game_config.py)
    template-специфичный конфиг — форма зависит от template_key. В отличие
    от Task — только draft/published/archived, без four-eyes ревью: чек-лист
    (game_scenario_checklist) и preview-гейт ниже заменяют собой approve.
    updated_at нужен для staleness-проверки на публикации: чек-лист/preview,
    пройденные ДО последнего редактирования конфига, публикацию не
    разблокируют — иначе можно отредактировать текст после чек-листа и
    опубликовать непроверенное.
    """
    __tablename__ = "game_scenarios"

    TEMPLATE_KEYS = ("derivfall", "integralbuilder", "mathlab")
    STATUSES = ("draft", "published", "archived")

    id = Column(Integer, primary_key=True, index=True)
    template_key = Column(String, nullable=False)
    config = Column(JSON, nullable=False)
    status = Column(String, nullable=False, default="draft")
    level_range = Column(JSON, nullable=True)  # [min, max], 1..5 — та же шкала, что difficulty-проп у всех трёх шаблонов
    availability_from = Column(DateTime, nullable=True)
    availability_to = Column(DateTime, nullable=True)
    # R3 task 6: nullable "на первое время", как и Task.skill_id в R1 — без
    # темы попытка всё равно пишется в attempts (аналитика/дашборд), но
    # mastery_service нечего пересчитывать (см. app/services/game_attempts.py).
    skill_id = Column(Integer, ForeignKey("skills.id"), nullable=True)
    created_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    preview_passed_at = Column(DateTime, nullable=True)
    published_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    # Без onupdate: должен двигаться ТОЛЬКО когда реально меняется config
    # (см. update_scenario в app/routes/game_scenarios.py), а не при любом
    # сохранении строки — иначе preview/checklist сами себя делают
    # "устаревшими" сразу после прохождения (onupdate сработал бы и на них).
    updated_at = Column(DateTime, nullable=True)
    # Встроенный сценарий (app/services/builtin_scenarios.py): ключ вида
    # "derivfall" или "mathlab:limits". NULL — сценарий создан администратором.
    # По нему игра без настройки получает контент по умолчанию, а архив
    # встроенного сценария считается явным решением администратора.
    builtin_key = Column(String(40), nullable=True, unique=True)

    created_by_admin = relationship("Admin")
    skill = relationship("Skill")


class GameScenarioChecklistItem(Base):
    """
    R3 task 2: фиксация ручного контентного чек-листа перед публикацией
    (аудируемо — см. docs/roadmap/product-technical-plan.md R3 §3). Строка
    существует = пункт отмечен; checked_at сверяется с
    GameScenario.updated_at на публикации (см. комментарий там же).
    """
    __tablename__ = "game_scenario_checklist"
    __table_args__ = (
        UniqueConstraint("scenario_id", "item_key", name="uq_game_scenario_checklist_scenario_item"),
    )

    ITEM_KEYS = ("texts_correct", "no_placeholders", "katex_renders")

    id = Column(Integer, primary_key=True, index=True)
    scenario_id = Column(Integer, ForeignKey("game_scenarios.id"), nullable=False)
    item_key = Column(String, nullable=False)
    checked_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    checked_at = Column(DateTime, default=datetime.utcnow)

    scenario = relationship("GameScenario")
    checked_by_admin = relationship("Admin")


class ContentFlag(Base):
    """
    R2 task 7: пост-публикационный мониторинг. anomaly — создаётся системой
    (app/services/content_quality.py) по агрегатам attempts опубликованного
    AI-задания и автоматически возвращает Task в in_review — единственный
    случай, когда статус контента меняет не человек, а система. complaint —
    жалоба staff после публикации; сама по себе статус НЕ меняет (см.
    docs/roadmap/product-technical-plan.md, R2 §7: "жалоба... статус меняет
    только человек") — только видна на экране "аналитика качества", решение
    принимает reviewer вручную (return_to_review/archive).
    """
    __tablename__ = "content_flags"

    FLAG_TYPES = ("anomaly", "complaint")
    STATUSES = ("open", "resolved", "dismissed")

    id = Column(Integer, primary_key=True, index=True)
    # ondelete=CASCADE (R4) — та же причина, что у ContentStatusHistory
    # выше: жалоба/аномалия на удалённое задание бессмысленна сама по себе.
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False)
    flag_type = Column(String, nullable=False)
    details = Column(JSON, nullable=True)
    status = Column(String, nullable=False, default="open")
    created_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    resolved_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    resolved_at = Column(DateTime, nullable=True)

    task = relationship("Task")


class UserProgress(Base):
    __tablename__ = "user_progress"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    current_level = Column(Integer, default=1)
    total_points = Column(Integer, default=0)
    completed_locations = Column(String, default="[]")  # JSON массив с ID локаций
    unlocked_achievements = Column(String, default="[]")  # JSON массив с ID достижений


# Модель раздела математики
class Subject(Base):
    __tablename__ = "subjects"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    code = Column(String, unique=True, index=True, nullable=False)
    description = Column(String, nullable=True)
    order = Column(Integer, default=0)
    icon = Column(String, nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    # Связь с заданиями
    tasks = relationship("Task", back_populates="subject_ref")
    skills = relationship("Skill", back_populates="subject")


# Тема внутри раздела — единица, по которой считается уровень освоения
# (базовый/стандартный/продвинутый). См. .claude/skills/secure-coding для
# связанных требований и docs/roadmap/product-technical-plan.md (R1, §1.2).
class Skill(Base):
    __tablename__ = "skills"
    __table_args__ = (
        UniqueConstraint("subject_id", "code", name="uq_skills_subject_id_code"),
    )

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False)
    name = Column(String, nullable=False)
    code = Column(String, nullable=False)
    order = Column(Integer, default=0)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    subject = relationship("Subject", back_populates="skills")


# ---------------------------------------------------------------------------
# Матричные мини-игры (roadmap «Матричные мини-игры», Фаза 0)
#
# Гибридная модель (см. решение по roadmap): завершение игры продолжает идти
# через GameScenario/submit-attempt -> attempts (дашборд + mastery), а эти
# таблицы добавляют то, чего в существующей схеме НЕТ: гранулярную телеметрию
# каждого действия (для воронки по уровням и поиска точек отвала, Фаза 5),
# межсессионный прогресс по уровням и результаты pre/post-квизов (Фаза 6).
# game_id — строковый ключ игры ('gauss_jordan' | 'eigen_arrow'), а не FK:
# семейство матричных игр живёт своим набором уровней, не привязанным 1:1 к
# конкретной строке subjects/skills. PK — Integer, как во всей остальной схеме.
# ---------------------------------------------------------------------------

class GameSession(Base):
    """
    Один заход пользователя в игру. Группирует события (game_events) в сессию,
    чтобы Фаза 5 могла считать длину сессии и число уровней за сессию.
    ended_at проставляется, когда клиент присылает батч с end_session=true (или
    остаётся NULL, если игрок ушёл, не закрыв сессию — это тоже сигнал для
    аналитики, а не ошибка).

    Своего списка допустимых game_id здесь нет намеренно: он жил тут раньше и
    отставал от каталога — школьные игры слали телеметрию, она принималась и
    сохранялась, а в аналитике не показывалась вовсе. Допустимые id проверяет
    схема (catalog_ids), перечень для аналитики берётся из internal_ids().
    """
    __tablename__ = "game_sessions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game_id = Column(String, nullable=False, index=True)
    started_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    ended_at = Column(DateTime, nullable=True)

    user = relationship("User")


class GameEvent(Base):
    """
    Одно телеметрическое событие внутри сессии (level_start, move_made,
    iteration_made, level_complete, level_abandon, ...). event_type — свободная
    строка (набор типов задаёт клиент каждой игры, backend их не
    перечисляет — новый тип события не должен требовать миграции). payload —
    произвольный JSON с деталями события (тип хода, Δθ, число ходов и т.п.).
    client_ts — время события НА КЛИЕНТЕ: события могут копиться в офлайн-
    очереди (Фаза 7) и долетать пачкой позже created_at, поэтому порядок для
    аналитики надо брать по client_ts, а не по времени вставки.
    """
    __tablename__ = "game_events"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("game_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    event_type = Column(String, nullable=False, index=True)
    payload = Column(JSON, nullable=True)
    client_ts = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    session = relationship("GameSession")


class UserGameProgress(Base):
    """
    Лучший результат пользователя на каждом уровне игры — межсессионно, в
    Postgres (не localStorage: иначе retention и прогресс между устройствами
    физически не собрать). best_metric — ходы (игра A) или итерации (игра B);
    в обеих играх МЕНЬШЕ = лучше, поэтому апсерт хранит минимум при равных
    звёздах (см. app/routes/games.py). level_id — строковый ключ уровня из
    конфига игры.
    """
    __tablename__ = "user_game_progress"
    __table_args__ = (
        UniqueConstraint("user_id", "game_id", "level_id", name="uq_user_game_progress_user_game_level"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    # Индекс по game_id нужен лидерборду одной игры и аналитике: уникальный
    # ключ выше начинается с user_id, поэтому для выборки «все записи по одной
    # игре» он бесполезен и БД шла бы полным перебором таблицы.
    game_id = Column(String, nullable=False, index=True)
    level_id = Column(String, nullable=False)
    best_stars = Column(Integer, nullable=False, default=0)
    best_metric = Column(Integer, nullable=True)  # ходы (A) / итерации (B), меньше = лучше
    completed_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User")


class UserGameState(Base):
    """
    Произвольное сохранение игры — одна строка на пару (пользователь, игра).

    Таблица намеренно ОБЩАЯ, а не заведена под конкретную игру: у проекта
    правило «уровни живут в коде, а не в БД», и плодить idle_workshops /
    user_idle_chain / user_idle_state под каждую новую игру означало бы
    миграцию на каждую игру. Здесь бэкенд не знает и не должен знать, что
    лежит в state, — это внутренний формат клиента конкретной игры (для
    «Империи базисов»: цепочка цехов, разблокированное, валюта, отметка
    последнего начисления).

    Отличие от user_game_progress: там результат ЗАВЕРШЁННОГО уровня (звёзды,
    метрика, «меньше = лучше»), здесь — незавершённое состояние, к которому
    игрок возвращается. Первая нужна аналитике и рейтингу, вторая — самой
    игре, и смешивать их в одной строке значило бы, что каждое автосохранение
    трогает запись, по которой считается лидерборд.

    updated_at — серверное время последней записи. Idle-начисление считается
    от него, а не от часов клиента: иначе перевод системного времени вперёд
    начислял бы ресурсы за «оффлайн», которого не было.
    """
    __tablename__ = "user_game_state"
    __table_args__ = (
        UniqueConstraint("user_id", "game_id", name="uq_user_game_state_user_game"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game_id = Column(String, nullable=False)
    state = Column(JSON, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    user = relationship("User")


class AssessmentResult(Base):
    """
    Результат диагностического квиза до (pre) или после (post) использования
    игр — ось «качество усвоения» (Фаза 6), отдельная от вовлечённости
    (Фаза 5). primary_game фиксирует, в какую игру пользователь играл больше
    на момент теста, чтобы считать Δ(score) в разрезе по игре. answers — сырые
    ответы для последующего разбора, score — итоговый балл.
    """
    __tablename__ = "assessment_results"

    QUIZ_TYPES = ("pre", "post")

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    quiz_type = Column(String, nullable=False)
    primary_game = Column(String, nullable=True)
    score = Column(Integer, nullable=False, default=0)
    answers = Column(JSON, nullable=True)
    taken_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User")


class ExamTask(Base):
    """
    Задание банка подготовки к экзаменам (ОГЭ/ЕГЭ). Отдельно от Task (у того —
    адвенчер + тяжёлый ревью-воркфлоу): здесь другой разрез (экзамен/трек/номер
    КИМ/тема), большие объёмы и портируемые контент-паки (см.
    app/services/content_pack.py). source: ai|import|manual. external_id —
    стабильный ключ из источника для дедупликации при импорте пака.
    Ответ/разбор наружу студенту не отдаются до проверки (см. app/routes/exam.py).
    """
    __tablename__ = "exam_tasks"

    EXAMS = ("oge", "ege")
    TRACKS = ("base", "profile")  # у ЕГЭ; у ОГЭ track=None
    ANSWER_TYPES = ("single_answer", "multiple_choice")
    SOURCES = ("ai", "import", "manual")

    id = Column(Integer, primary_key=True, index=True)
    exam = Column(String, nullable=False, index=True)
    track = Column(String, nullable=True, index=True)
    task_number = Column(Integer, nullable=True, index=True)   # номер задания в КИМ
    topic = Column(String, nullable=True, index=True)
    difficulty = Column(Integer, nullable=False, default=1)     # 1..3
    statement = Column(String, nullable=False)                 # условие
    answer_type = Column(String, nullable=False, default="single_answer")
    answer = Column(String, nullable=True)                     # для single_answer
    choices = Column(JSON, nullable=True)                      # для multiple_choice
    solution = Column(String, nullable=True)                   # разбор
    source = Column(String, nullable=False, default="manual")
    external_id = Column(String, nullable=True, index=True)    # дедуп при импорте
    created_at = Column(DateTime, default=datetime.utcnow)


class TutorProfile(Base):
    """
    Публичный профиль репетитора в маркетплейсе. Связь 1:1 с User — наличие
    профиля и делает пользователя репетитором (отдельного флага в users нет,
    чтобы не трогать таблицу учеников).

    Публикацию решают ДВА независимых условия, и путать их нельзя:
      * status  — прошёл ли человек модерацию (решает администратор);
      * is_listed — хочет ли он сейчас показываться (решает сам репетитор).
    В каталог попадает только approved + is_listed. Раньше профиль публиковался
    сразу при сохранении, поэтому в каталоге оказывались черновики вроде
    заголовка «егэ» — заявка и появилась ровно из-за этого.

    Черновик можно править сколько угодно; отправка заявки переводит его в
    pending и дальше редактирование закрыто до ответа администратора — иначе
    модератор смотрел бы один текст, а публиковался бы другой.
    """
    __tablename__ = "tutor_profiles"

    STATUSES = ("draft", "pending", "approved", "rejected")

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), unique=True, nullable=False, index=True)
    headline = Column(String, nullable=False)      # «Репетитор по математике, ЕГЭ/ОГЭ»
    bio = Column(String, nullable=True)            # о себе
    subjects = Column(JSON, nullable=True)         # список направлений/тем (строки)
    hourly_rate = Column(Integer, nullable=True)   # ставка ₽/час; NULL — не указана
    is_listed = Column(Boolean, default=True)      # виден в маркетплейсе
    created_at = Column(DateTime, default=datetime.utcnow)

    # --- Модерация заявки на репетиторство ---
    status = Column(String, nullable=False, default="draft", index=True)
    applied_at = Column(DateTime, nullable=True)       # когда отправлена заявка
    reviewed_at = Column(DateTime, nullable=True)      # когда рассмотрена
    reviewed_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    # Комментарий администратора. При отказе обязателен и показывается
    # репетитору: «нет» без причины нечего исправлять.
    review_note = Column(String, nullable=True)

    user = relationship("User")
    reviewed_by = relationship("Admin")


class TutorStudent(Base):
    """
    Связь «репетитор ↔ ученик». Ученик выбирает репетитора в маркетплейсе и
    создаёт связь (status=pending — заявка); репетитор принимает (status=active).
    Пара уникальна, чтобы не плодить дубли. Обе стороны — обычные users.

    declined — репетитор отказал. Статус нужен именно как запись, а не удаление
    строки: удалённая заявка тут же подавалась снова, и отказ ничего не значил.
    Ученик видит отказ и может отправить заявку заново вручную.
    """
    __tablename__ = "tutor_students"
    __table_args__ = (UniqueConstraint("tutor_id", "student_id", name="uq_tutor_student"),)

    STATUSES = ("pending", "active", "declined")

    id = Column(Integer, primary_key=True, index=True)
    tutor_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    status = Column(String, nullable=False, default="pending")
    # Сообщение ученика при подаче заявки: что нужно, какой класс, к чему готовится.
    # Без него репетитор принимал решение по одному имени.
    message = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    responded_at = Column(DateTime, nullable=True)


class TutorAssignment(Base):
    """
    Задание, которое репетитор назначил своему ученику (Фаза 3). Универсальный
    контейнер: kind говорит, на что задание ссылается (игра/номер экзамена/
    произвольное), а link — уже готовый внутренний путь, который строит фронт
    при создании (например /exam/train?exam=ege&task_number=7 или /games/speed-math).
    Так бэкенд не знает про маршрутизацию фронта и остаётся простым; для
    kind=custom ссылки нет — только текст задания. Выполнение отмечает сам
    ученик (status assigned → done).
    """
    __tablename__ = "tutor_assignments"

    KINDS = ("exam", "game", "material", "custom")
    STATUSES = ("assigned", "done")

    id = Column(Integer, primary_key=True, index=True)
    tutor_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    kind = Column(String, nullable=False, default="custom")
    title = Column(String, nullable=False)          # что делать (заголовок задания)
    link = Column(String, nullable=True)            # внутренний путь фронта; NULL для custom
    note = Column(String, nullable=True)            # комментарий/инструкция репетитора
    due_at = Column(DateTime, nullable=True)        # срок; NULL — без срока
    status = Column(String, nullable=False, default="assigned")
    created_at = Column(DateTime, default=datetime.utcnow)
    completed_at = Column(DateTime, nullable=True)


class TutorSession(Base):
    """
    Запланированное занятие/конференция между репетитором и учеником (Фаза 5).
    Из этих записей собирается «календарь» репетитора (кто и когда) и агенда
    ближайших встреч у ученика. meeting_url — внешняя ссылка на видеосвязь
    (Zoom/Meet/…), в отличие от заданий здесь это допустимо и ожидаемо.
    starts_at хранится в UTC; локальное время показывает фронт.
    """
    __tablename__ = "tutor_sessions"

    STATUSES = ("scheduled", "cancelled")

    id = Column(Integer, primary_key=True, index=True)
    tutor_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    starts_at = Column(DateTime, nullable=False, index=True)
    duration_min = Column(Integer, nullable=False, default=60)
    title = Column(String, nullable=True)          # тема занятия
    meeting_url = Column(String, nullable=True)     # ссылка на видеовстречу
    note = Column(String, nullable=True)
    status = Column(String, nullable=False, default="scheduled")
    created_at = Column(DateTime, default=datetime.utcnow)


class TutorContent(Base):
    """
    Собственный контент репетитора (Фаза 4): его задачи и материалы, которые он
    заводит сам и потом назначает ученикам (назначение — обычный TutorAssignment
    с kind="material" и link на просмотрщик /tutors/material/{id}). kind:
    task — с ответом для самопроверки; material — справочный текст/ссылка.
    attachment_url — внешняя ссылка на файл (pdf/doc/…). Виден владельцу и его
    активным ученикам (см. проверку доступа в routes/tutors.py).
    """
    __tablename__ = "tutor_content"

    KINDS = ("task", "material")

    id = Column(Integer, primary_key=True, index=True)
    tutor_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    kind = Column(String, nullable=False, default="material")
    title = Column(String, nullable=False)
    body = Column(String, nullable=True)            # текст задачи/материала
    answer = Column(String, nullable=True)          # ответ (для kind=task, самопроверка)
    attachment_url = Column(String, nullable=True)  # внешняя ссылка на файл
    created_at = Column(DateTime, default=datetime.utcnow)


# ---------------------------------------------------------------------------
# Учебная архитектура (docs/LEARNING_ARCHITECTURE.md): доступность игр,
# группы учеников, учебные карты с версиями и назначения. Игры исполняются
# без карт и назначений — эти таблицы организуют и требуют контент, но не
# управляют его запуском.
# ---------------------------------------------------------------------------

class GameSetting(Base):
    """
    Решение администратора о доступности игры каталога. Нет строки — игра
    опубликована (каталог в коде — источник того, ЧТО существует; эта таблица —
    только отклонения). archived — снята с публикации: не показывается ученикам
    и не принимает результаты, история результатов при этом сохраняется.
    """
    __tablename__ = "game_settings"

    STATUSES = ("published", "archived")

    game_id = Column(String(64), primary_key=True)
    status = Column(String(16), nullable=False, default="published")
    note = Column(String(500), nullable=True)
    updated_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class StudentGroup(Base):
    """Учебная группа (класс). Ученик состоит не более чем в одной группе."""
    __tablename__ = "student_groups"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    description = Column(String(500), nullable=True)
    archived_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class StudentGroupMember(Base):
    """Членство в группе. user_id уникален: перевод в другую группу — замена строки."""
    __tablename__ = "student_group_members"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("student_groups.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    joined_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    group = relationship("StudentGroup")
    user = relationship("User")


# ---------------------------------------------------------------------------
# Роли и группы преподавателей (docs/ROLES.md, ВКР-02). Только новые таблицы:
# существующие запросы их не читают, а обращения к ним закрыты флагом
# teacher_accounts — код не ломается на базе, где миграция ещё не применена.
# ---------------------------------------------------------------------------

class UserRole(Base):
    """Роль пользователя, отличная от ученика. Нет строки — ученик."""
    __tablename__ = "user_roles"

    ROLES = ("teacher", "university")

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role = Column(String(16), nullable=False)
    assigned_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    # NULL — выбрал сам при регистрации.
    assigned_by_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="SET NULL"), nullable=True)


class GroupOwner(Base):
    """Преподаватель, которому принадлежит группа. Группы без строки ведут сотрудники."""
    __tablename__ = "group_owners"

    group_id = Column(Integer, ForeignKey("student_groups.id", ondelete="CASCADE"), primary_key=True)
    teacher_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class GroupInvite(Base):
    """Приглашение в группу по ссылке. Хранится только хеш кода."""
    __tablename__ = "group_invites"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("student_groups.id", ondelete="CASCADE"), nullable=False, index=True)
    code_hash = Column(String(64), nullable=False, unique=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    revoked_at = Column(DateTime, nullable=True)


class AssignmentAuthor(Base):
    """Преподаватель-автор назначения (assignments.created_by_admin_id — только для сотрудников)."""
    __tablename__ = "assignment_authors"

    assignment_id = Column(Integer, ForeignKey("assignments.id", ondelete="CASCADE"), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)


class Organization(Base):
    """Вуз и его представитель. Преподаватель принимает приглашение вуза или его подключает сотрудник."""
    __tablename__ = "organizations"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(200), nullable=False)
    representative_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class OrganizationTeacher(Base):
    """Преподаватель подключён не более чем к одной организации."""
    __tablename__ = "organization_teachers"

    teacher_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    organization_id = Column(Integer, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class OrganizationSubscription(Base):
    """
    Подписка вуза (ВКР-15): заявка представителя и её активация сотрудником.
    Платежа платформа не принимает (ВКР-08) — document называет основание.
    """
    __tablename__ = "organization_subscriptions"

    STATUSES = ("requested", "active", "cancelled")
    TERMS = (1, 3, 6, 12)

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(12), nullable=False, default="requested")
    seats = Column(Integer, nullable=False)
    months = Column(Integer, nullable=False)
    requested_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    requested_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    starts_on = Column(Date, nullable=True)
    ends_on = Column(Date, nullable=True)  # включительно
    document = Column(String(120), nullable=True)
    activated_by_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="SET NULL"), nullable=True)
    activated_at = Column(DateTime, nullable=True)
    cancelled_at = Column(DateTime, nullable=True)


class UserSubscription(Base):
    """
    Личный тариф ученика или преподавателя (ВКР-07). Пока его выдаёт только
    сотрудник по документу; оплата — ВКР-08. Каталог цен — services/tariffs.py.
    """
    __tablename__ = "user_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    plan = Column(String(12), nullable=False)  # student | teacher
    months = Column(Integer, nullable=False)
    price_kopecks = Column(Integer, nullable=True)  # пусто — выдано без оплаты
    status = Column(String(12), nullable=False, default="active")  # active | cancelled
    starts_on = Column(Date, nullable=False)
    ends_on = Column(Date, nullable=False)  # включительно
    source = Column(String(12), nullable=False, default="staff")
    document = Column(String(120), nullable=True)
    granted_by_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    cancelled_at = Column(DateTime, nullable=True)


class OrganizationInvite(Base):
    """Приглашение преподавателя в вуз. Принимает он сам; хранится хеш кода."""
    __tablename__ = "organization_invites"

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    email = Column(String(254), nullable=False)  # в нижнем регистре
    code_hash = Column(String(64), nullable=False, unique=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    revoked_at = Column(DateTime, nullable=True)
    accepted_at = Column(DateTime, nullable=True)
    accepted_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


class GroupRoster(Base):
    """
    Строка загруженного преподавателем списка группы (ВКР-13): кого пригласили и
    кто присоединился. Членство по-прежнему хранится в student_group_members.
    """
    __tablename__ = "group_roster"
    __table_args__ = (UniqueConstraint("group_id", "email", name="uq_group_roster_group_email"),)

    EMAIL_STATUSES = ("none", "pending", "sending", "sent", "failed")

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("student_groups.id", ondelete="CASCADE"), nullable=False, index=True)
    email = Column(String(254), nullable=False, index=True)  # в нижнем регистре
    name = Column(String(120), nullable=True)
    invite_id = Column(Integer, ForeignKey("group_invites.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    joined_at = Column(DateTime, nullable=True)
    declined_at = Column(DateTime, nullable=True)  # ученик скрыл приглашение; преподавателю не показывается
    email_status = Column(String(8), nullable=False, default="none")
    status_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class LearnerProfile(Base):
    """
    Ответы онбординга (ВКР-04). План не хранится: он считается при чтении из
    этих ответов и попыток ученика, поэтому пересчёт не плодит заданий.
    """
    __tablename__ = "learner_profiles"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    motive = Column(String(16), nullable=False)
    subject_id = Column(Integer, nullable=True)  # не FK: раздел могут удалить
    skill_ids = Column(JSON, nullable=False, default=list)
    result = Column(String(16), nullable=True)
    level = Column(String(16), nullable=False)
    daily_minutes = Column(Integer, nullable=False)
    deadline = Column(Date, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


# ---------------------------------------------------------------------------
# Каталог тем для учебных планов (docs/CATALOG.md, ВКР-01). Только новые
# таблицы: skills, task_groups и tasks не меняются.
# ---------------------------------------------------------------------------

class CatalogSkill(Base):
    """
    Тема в каталоге: какие наборы служат практикой и итоговой проверкой и какой
    результат проверки засчитывает тему. Без published_at тема в планы не идёт.
    """
    __tablename__ = "catalog_skills"

    skill_id = Column(Integer, ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)
    practice_group_id = Column(Integer, ForeignKey("task_groups.id", ondelete="SET NULL"), nullable=True)
    recheck_group_id = Column(Integer, ForeignKey("task_groups.id", ondelete="SET NULL"), nullable=True)
    min_correct = Column(Integer, nullable=True)
    # Редактор проверил оценки длительности: у заданий есть значение по умолчанию.
    durations_confirmed = Column(Boolean, nullable=False, default=False)
    meta = Column(JSON, nullable=True)  # предпосылки словами, раздел курса, исследование
    published_at = Column(DateTime, nullable=True)
    published_by_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="SET NULL"), nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class SkillPrerequisite(Base):
    """skill_id можно изучать после requires_skill_id."""
    __tablename__ = "skill_prerequisites"

    skill_id = Column(Integer, ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)
    requires_skill_id = Column(Integer, ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)


class LearningMap(Base):
    """
    Учебная карта — маршрут из этапов. draft_stages правятся свободно; ученики
    видят только опубликованную версию (learning_map_versions), поэтому правка
    черновика не ломает маршрут, по которому уже идут. Этап:
    {"key": стабильный id, "title": str, "content": {"type": "game", "id": id
    каталога}, "requires": [ключи этапов]}.
    """
    __tablename__ = "learning_maps"

    STATUSES = ("draft", "published", "archived")

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(160), nullable=False)
    description = Column(String(1000), nullable=True)
    # Учебный уровень (User.LEVELS) для выбора карты по умолчанию; NULL — любой.
    level = Column(String(16), nullable=True)
    status = Column(String(16), nullable=False, default="draft")
    # Карта по умолчанию для учеников без назначенной карты (не больше одной на уровень).
    is_default = Column(Boolean, nullable=False, default=False)
    draft_stages = Column(JSON, nullable=False, default=list)
    # Номер последней опубликованной версии; 0 — ещё не публиковалась.
    published_version = Column(Integer, nullable=False, default=0)
    published_at = Column(DateTime, nullable=True)
    archived_at = Column(DateTime, nullable=True)
    created_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class LearningMapVersion(Base):
    """Неизменяемый снимок опубликованной карты. Назначение ссылается на версию."""
    __tablename__ = "learning_map_versions"
    __table_args__ = (UniqueConstraint("map_id", "version", name="uq_learning_map_versions_map_version"),)

    id = Column(Integer, primary_key=True, index=True)
    map_id = Column(Integer, ForeignKey("learning_maps.id", ondelete="CASCADE"), nullable=False, index=True)
    version = Column(Integer, nullable=False)
    title = Column(String(160), nullable=False)
    stages = Column(JSON, nullable=False)
    published_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    published_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class Assignment(Base):
    """
    Назначение администратора: игра или учебная карта — ученику или группе.
    Для карты фиксируется версия на момент назначения: последующие
    публикации не меняют требований задним числом. Новые участники группы
    получают её активные назначения (назначение группе вычисляется по
    текущему составу); выполненное остаётся за учеником и при переводе.
    """
    __tablename__ = "assignments"

    TARGET_TYPES = ("user", "group")
    CONTENT_TYPES = ("game", "map")
    STATUSES = ("active", "withdrawn")

    id = Column(Integer, primary_key=True, index=True)
    target_type = Column(String(8), nullable=False)
    target_id = Column(Integer, nullable=False, index=True)
    content_type = Column(String(8), nullable=False)
    content_id = Column(String(64), nullable=False)
    map_version = Column(Integer, nullable=True)
    title = Column(String(200), nullable=False)
    note = Column(String(1000), nullable=True)
    due_at = Column(DateTime, nullable=True)
    status = Column(String(16), nullable=False, default="active")
    created_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    withdrawn_at = Column(DateTime, nullable=True)


class AssignmentProgress(Base):
    """
    Выполнение назначения учеником. Пишется ТОЛЬКО результатом, полученным в
    контексте этого назначения (игра открыта из назначения): самостоятельная
    практика назначение не закрывает. done — выполненные этапы (для игры —
    один этап "game"), evidence — что именно засчитано.
    """
    __tablename__ = "assignment_progress"
    __table_args__ = (UniqueConstraint("assignment_id", "user_id", name="uq_assignment_progress_assignment_user"),)

    id = Column(Integer, primary_key=True, index=True)
    assignment_id = Column(Integer, ForeignKey("assignments.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    done = Column(JSON, nullable=False, default=list)
    evidence = Column(JSON, nullable=False, default=list)
    completed_at = Column(DateTime, nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


# ---------------------------------------------------------------------------
# AI Gateway (docs/AI_GATEWAY.md). Секреты — только шифртекст (app/ai/secrets.py);
# тексты промптов и ответов в журнале не хранятся.
# ---------------------------------------------------------------------------

class AIConnection(Base):
    """Подключение к провайдеру. Несколько подключений одного провайдера допустимы."""
    __tablename__ = "ai_connections"

    STATUSES = ("active", "disabled", "archived")

    id = Column(Integer, primary_key=True, index=True)
    uid = Column(String(36), nullable=False, unique=True)  # входит в AAD шифрования
    provider = Column(String(32), nullable=False)
    name = Column(String(120), nullable=False)
    params = Column(JSON, nullable=False, default=dict)  # несекретные поля (регион, folder_id, base_url)
    secrets = Column(JSON, nullable=False, default=dict)  # {поле: "v1:<шифртекст>"}
    secret_hints = Column(JSON, nullable=False, default=dict)  # {поле: "…abcd"}
    status = Column(String(16), nullable=False, default="active")
    last_test_at = Column(DateTime, nullable=True)
    last_test_ok = Column(Boolean, nullable=True)
    last_test_message = Column(String(500), nullable=True)
    created_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class AIModel(Base):
    """
    Модель в реестре. Характеристики и цены вводятся вручную или берутся из
    ответа API провайдера; неизвестное остаётся NULL (не выдумывается).
    Цены — за 1 млн токенов в валюте currency, с датой и источником.
    """
    __tablename__ = "ai_models"
    __table_args__ = (UniqueConstraint("connection_id", "model_id", name="uq_ai_models_connection_model"),)

    STATUSES = ("active", "disabled", "archived")

    id = Column(Integer, primary_key=True, index=True)
    connection_id = Column(Integer, ForeignKey("ai_connections.id", ondelete="CASCADE"), nullable=False, index=True)
    model_id = Column(String(200), nullable=False)
    display_name = Column(String(200), nullable=False)
    status = Column(String(16), nullable=False, default="active")
    capabilities = Column(JSON, nullable=False, default=dict)
    context_window = Column(Integer, nullable=True)
    max_output_tokens = Column(Integer, nullable=True)
    default_params = Column(JSON, nullable=False, default=dict)
    priority = Column(Integer, nullable=False, default=100)
    input_price_per_mtok = Column(Numeric(14, 6), nullable=True)
    output_price_per_mtok = Column(Numeric(14, 6), nullable=True)
    currency = Column(String(3), nullable=True)
    price_date = Column(Date, nullable=True)
    price_source = Column(String(300), nullable=True)
    rpm_limit = Column(Integer, nullable=True)
    notes = Column(String(1000), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    connection = relationship("AIConnection")


class AIRoute(Base):
    """
    Маршрут назначения (purpose): упорядоченная цепочка моделей. chain —
    [{"model": id ai_models, "timeout_s": 20, "max_tokens": 600}], длина
    ограничена кодом. allow_external=False — только локальные провайдеры
    (данные не покидают инфраструктуру).
    """
    __tablename__ = "ai_routes"

    id = Column(Integer, primary_key=True, index=True)
    purpose = Column(String(40), nullable=False, unique=True)
    enabled = Column(Boolean, nullable=False, default=False)
    chain = Column(JSON, nullable=False, default=list)
    allow_fallback = Column(Boolean, nullable=False, default=True)
    allow_external = Column(Boolean, nullable=False, default=True)
    max_cost_per_request = Column(Numeric(14, 6), nullable=True)
    updated_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class AISetting(Base):
    """Настройки шлюза (лимиты, режим Чубзика). value — JSON, ключи фиксированы в коде."""
    __tablename__ = "ai_settings"

    key = Column(String(64), primary_key=True)
    value = Column(JSON, nullable=False)
    updated_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class AIUsageCounter(Base):
    """
    Счётчики бюджета: scope ("global", "purpose:hint", "user:<id>", "admin:<id>")
    x период ("day:2026-12-19" / "month:2026-12"). Резервирование —
    условный UPDATE (app/ai/budget.py), без гонок чтение-запись.
    """
    __tablename__ = "ai_usage_counters"
    __table_args__ = (UniqueConstraint("scope", "period_key", name="uq_ai_usage_counters_scope_period"),)

    id = Column(Integer, primary_key=True, index=True)
    scope = Column(String(64), nullable=False)
    period_key = Column(String(24), nullable=False)
    requests = Column(Integer, nullable=False, default=0)
    reserved_requests = Column(Integer, nullable=False, default=0)
    cost = Column(Numeric(16, 6), nullable=False, default=0)
    reserved_cost = Column(Numeric(16, 6), nullable=False, default=0)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class AIRequestLog(Base):
    """
    Журнал запросов к LLM: только метаданные. Тексты промптов и ответов не
    хранятся; error_message очищен от секретов. Токены — только сообщённые
    провайдером (NULL, если не сообщены); стоимость — по ценам реестра,
    cost_known=False, если цена неизвестна.
    """
    __tablename__ = "ai_request_log"
    __table_args__ = (Index("ix_ai_request_log_created", "created_at"),)

    id = Column(Integer, primary_key=True, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    request_id = Column(String(64), nullable=True)
    purpose = Column(String(40), nullable=False)
    connection_id = Column(Integer, ForeignKey("ai_connections.id", ondelete="SET NULL"), nullable=True)
    model_db_id = Column(Integer, ForeignKey("ai_models.id", ondelete="SET NULL"), nullable=True)
    provider = Column(String(32), nullable=True)
    model = Column(String(200), nullable=True)
    hop = Column(Integer, nullable=False, default=0)  # позиция в цепочке fallback
    attempt = Column(Integer, nullable=False, default=1)
    status = Column(String(16), nullable=False)  # ok | error | skipped | denied
    error_kind = Column(String(24), nullable=True)
    error_message = Column(String(500), nullable=True)
    latency_ms = Column(Integer, nullable=True)
    input_tokens = Column(Integer, nullable=True)
    output_tokens = Column(Integer, nullable=True)
    cost = Column(Numeric(16, 6), nullable=True)
    currency = Column(String(3), nullable=True)
    cost_known = Column(Boolean, nullable=False, default=False)
    actor_kind = Column(String(16), nullable=True)  # student | admin | system
    actor_ref = Column(String(32), nullable=True)  # «admin:5» или хэш ученика
    is_test = Column(Boolean, nullable=False, default=False)  # mock-провайдер


class AIPrompt(Base):
    """Системный промпт назначения. Тексты — в версиях; активна опубликованная."""
    __tablename__ = "ai_prompts"

    id = Column(Integer, primary_key=True, index=True)
    key = Column(String(64), nullable=False, unique=True)
    purpose = Column(String(40), nullable=False)
    description = Column(String(500), nullable=True)
    allowed_vars = Column(JSON, nullable=False, default=list)
    published_version = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class AIPromptVersion(Base):
    __tablename__ = "ai_prompt_versions"
    __table_args__ = (UniqueConstraint("prompt_id", "version", name="uq_ai_prompt_versions_prompt_version"),)

    STATUSES = ("draft", "published", "archived")

    id = Column(Integer, primary_key=True, index=True)
    prompt_id = Column(Integer, ForeignKey("ai_prompts.id", ondelete="CASCADE"), nullable=False, index=True)
    version = Column(Integer, nullable=False)
    content = Column(Text, nullable=False)
    status = Column(String(16), nullable=False, default="draft")
    note = Column(String(300), nullable=True)
    author_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    published_at = Column(DateTime, nullable=True)


class AIPlaygroundScenario(Base):
    """Сохранённый сценарий сравнения моделей."""
    __tablename__ = "ai_playground_scenarios"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(160), nullable=False)
    system_prompt = Column(Text, nullable=True)
    user_prompt = Column(Text, nullable=False)
    params = Column(JSON, nullable=False, default=dict)
    expected = Column(JSON, nullable=True)  # детерминированная проверка ответа
    created_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class AIPlaygroundRun(Base):
    """Результат прогона: по модели — текст (обрезанный), время, токены, стоимость, оценки."""
    __tablename__ = "ai_playground_runs"

    id = Column(Integer, primary_key=True, index=True)
    scenario_id = Column(Integer, ForeignKey("ai_playground_scenarios.id", ondelete="SET NULL"), nullable=True)
    suite = Column(String(40), nullable=True)
    results = Column(JSON, nullable=False, default=list)
    created_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


# ---------------------------------------------------------------------------
# Флаги функций (docs/FEATURE_FLAGS.md), обратная связь и уведомления.
# ---------------------------------------------------------------------------

class FeatureFlag(Base):
    """
    Состояние флага. Список флагов и значения по умолчанию — в коде
    (app/services/feature_flags.py); строка здесь — только переопределение.
    rules: {"roles": [роли сотрудников], "groups": [id групп], "users": [id учеников]}
    — включение для части аудитории при выключенном глобальном значении.
    """
    __tablename__ = "feature_flags"

    key = Column(String(48), primary_key=True)
    enabled = Column(Boolean, nullable=False, default=False)
    rules = Column(JSON, nullable=False, default=dict)
    updated_by_admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class FeatureFlagChange(Base):
    __tablename__ = "feature_flag_changes"

    id = Column(Integer, primary_key=True, index=True)
    key = Column(String(48), nullable=False, index=True)
    old_value = Column(JSON, nullable=True)
    new_value = Column(JSON, nullable=False)
    reason = Column(String(300), nullable=True)
    admin_id = Column(Integer, ForeignKey("admins.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class Feedback(Base):
    """
    Сообщение об ошибке или предложение. context — только безопасные поля
    (id задания/игры, страница, язык, версия, тип устройства); куки, токены,
    ответы и личные данные не принимаются (app/routes/feedback.py).
    """
    __tablename__ = "feedback"

    CATEGORIES = ("math_error", "game_error", "technical", "bad_hint", "ui", "translation", "suggestion")
    STATUSES = ("new", "in_progress", "resolved", "rejected", "duplicate")
    PRIORITIES = ("low", "normal", "high", "critical")

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    reporter_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="SET NULL"), nullable=True)
    category = Column(String(24), nullable=False, index=True)
    message = Column(String(2000), nullable=False)
    context = Column(JSON, nullable=False, default=dict)
    ref_type = Column(String(24), nullable=True)  # exam_task | task | game | scenario | page
    ref_id = Column(String(64), nullable=True)
    status = Column(String(16), nullable=False, default="new", index=True)
    priority = Column(String(16), nullable=False, default="normal")
    assignee_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class FeedbackEvent(Base):
    """История обработки: смена статуса/приоритета/исполнителя, заметки, ответ автору."""
    __tablename__ = "feedback_events"

    id = Column(Integer, primary_key=True, index=True)
    feedback_id = Column(Integer, ForeignKey("feedback.id", ondelete="CASCADE"), nullable=False, index=True)
    admin_id = Column(Integer, ForeignKey("admins.id", ondelete="SET NULL"), nullable=True)
    kind = Column(String(16), nullable=False)  # status | priority | assign | note | reply
    payload = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class Notification(Base):
    """
    Уведомление ученика. Текст — ключ перевода + параметры (переводится на
    языке интерфейса). kind: assignment_new | assignment_due | review_result |
    feedback_reply | system | recommendation.
    """
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_created", "user_id", "created_at"),)

    KINDS = ("assignment_new", "assignment_due", "review_result", "feedback_reply", "system", "recommendation")
    # Обязательные (нельзя отключить): ответы на обращения и системные.
    MANDATORY = ("feedback_reply", "system")

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind = Column(String(24), nullable=False)
    params = Column(JSON, nullable=False, default=dict)
    link = Column(String(200), nullable=True)
    dedupe_key = Column(String(120), nullable=True)
    read_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class LessonVisit(Base):
    """
    Одно открытие занятия темы и сколько активного времени ученик в нём провёл
    (ВКР-10, docs/MEASUREMENT.md). Время присылает клиент, сервер не даёт ему
    превысить прошедшее по своим часам.
    """
    __tablename__ = "lesson_visits"
    __table_args__ = (UniqueConstraint("user_id", "visit_id", name="uq_lesson_visits_user_visit"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    skill_id = Column(Integer, ForeignKey("skills.id", ondelete="CASCADE"), nullable=False, index=True)
    step = Column(String(12), nullable=False)  # diagnostic | practice | recheck
    visit_id = Column(String(36), nullable=False)  # задаёт клиент: повторная отправка не плодит строк
    active_ms = Column(Integer, nullable=False, default=0)
    # Обе отметки ставит только сервер (app/services/lesson_time.py).
    ai_available = Column(Boolean, nullable=False, default=False, server_default=sa_false())
    ai_used = Column(Boolean, nullable=False, default=False, server_default=sa_false())
    started_at = Column(DateTime, nullable=False)
    last_seen_at = Column(DateTime, nullable=False)


class NotificationPreference(Base):
    __tablename__ = "notification_preferences"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    disabled_kinds = Column(JSON, nullable=False, default=list)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)
