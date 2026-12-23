"""
R2 task 2: пересчёт mastery_state по окну последних попыток на (user, skill).

Пороги ниже — начальные, тюнятся по мере накопления реальных данных (см.
docs/roadmap/product-technical-plan.md, R2 §7 — "холодный старт"). Здесь они
собраны в одном месте намеренно: любое изменение алгоритма должно быть видно
в golden-тестах (tests/test_mastery_service.py) одним диффом, а не
раскопками по всему сервисному слою.
"""
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.models import Attempt, LevelOverride, MasteryState, Task

LEVELS_ORDER = ("basic", "standard", "advanced")

# "Временно" из решения (R2 task 4) — конкретное число здесь, а не в роуте,
# по той же причине, что и пороги алгоритма: один файл, один дифф при смене.
OVERRIDE_DURATION_DAYS = 7

# Последние N попыток по (user, skill) — попытки старше окна не влияют на
# текущий уровень. Игровые попытки (source="game") участвуют наравне с
# обычными на уровне ЭТОГО окна — сам факт агрегации по многим попыткам
# и есть требование "не по одной попытке", отдельного веса источника пока
# не вводим (нет реальных game-попыток до R3).
WINDOW_SIZE = 10

# При таком количестве попыток в окне уверенность считается полной (100).
# Меньше — confidence пропорционально ниже; это то самое "холодный старт
# помечается низкой уверенностью" из плана.
FULL_CONFIDENCE_SAMPLES = 10

ADVANCED_ACCURACY = 0.85
ADVANCED_TIME_RATIO = 0.7   # решает быстрее 70% от estimated_time_seconds
ADVANCED_HINTS_RATE = 0.1   # подсказками пользуется реже, чем в 10% попыток

BASIC_ACCURACY = 0.5
BASIC_TIME_RATIO = 1.3      # решает медленнее 130% от estimated_time_seconds
BASIC_HINTS_RATE = 0.5      # подсказками пользуется в половине попыток и чаще


def _determine_level(accuracy: float, avg_time_ratio: Optional[float], hints_rate: float) -> str:
    is_fast_enough = avg_time_ratio is None or avg_time_ratio <= ADVANCED_TIME_RATIO
    if accuracy >= ADVANCED_ACCURACY and hints_rate <= ADVANCED_HINTS_RATE and is_fast_enough:
        return "advanced"

    is_too_slow = avg_time_ratio is not None and avg_time_ratio >= BASIC_TIME_RATIO
    if accuracy < BASIC_ACCURACY or hints_rate >= BASIC_HINTS_RATE or is_too_slow:
        return "basic"

    return "standard"


def _timed_task_id(attempt: Attempt) -> Optional[int]:
    """
    Задание, чей норматив времени относится к попытке. content_id годится
    только для content_type="task": у диагностики, игры и экзамена это номер из
    другой таблицы, и совпадение чисел с Task.id ничего не значит.
    """
    return attempt.content_id if attempt.content_type == "task" else attempt.task_id


def recompute(db: Session, user_id: int, skill_id: int) -> Optional[MasteryState]:
    """
    Пересчитывает и сохраняет mastery_state для (user_id, skill_id) по
    последним WINDOW_SIZE самостоятельным попыткам (без повторов после
    разбора). Возвращает None, если таких попыток вообще
    нет — нечего считать, старое состояние (если было) не трогаем.
    """
    attempts = (
        db.query(Attempt)
        .filter(Attempt.user_id == user_id, Attempt.skill_id == skill_id,
                Attempt.after_explanation.is_(False))
        .order_by(Attempt.created_at.desc(), Attempt.id.desc())
        .limit(WINDOW_SIZE)
        .all()
    )
    if not attempts:
        return None

    sample_size = len(attempts)
    accuracy = sum(1 for a in attempts if a.is_correct) / sample_size
    hints_rate = sum(1 for a in attempts if a.hints_used > 0) / sample_size

    # Нормативы времени тянем ОДНИМ запросом. Раньше здесь был запрос на каждую
    # попытку окна, а пересчёт запускается после каждой решённой задачи — то
    # есть до WINDOW_SIZE лишних round-trip'ов на один ответ ученика.
    timed = [(a, _timed_task_id(a)) for a in attempts if a.time_spent_ms is not None]
    norms: dict[int, int] = {}
    task_ids = {task_id for _, task_id in timed if task_id is not None}
    if task_ids:
        norms = {
            task_id: seconds
            for task_id, seconds in db.query(Task.id, Task.estimated_time_seconds)
            .filter(Task.id.in_(task_ids))
            .all()
            if seconds
        }

    time_ratios = []
    for a, task_id in timed:
        norm = norms.get(task_id)
        if norm:
            time_ratios.append((a.time_spent_ms / 1000) / norm)
    avg_time_ratio = sum(time_ratios) / len(time_ratios) if time_ratios else None

    level = _determine_level(accuracy, avg_time_ratio, hints_rate)
    confidence = round(min(1.0, sample_size / FULL_CONFIDENCE_SAMPLES) * 100)

    state = (
        db.query(MasteryState)
        .filter(MasteryState.user_id == user_id, MasteryState.skill_id == skill_id)
        .first()
    )
    if not state:
        state = MasteryState(user_id=user_id, skill_id=skill_id)
        db.add(state)

    state.level = level
    state.confidence = confidence
    state.sample_size = sample_size
    state.factors = {
        "accuracy": round(accuracy, 3),
        "avg_time_ratio": round(avg_time_ratio, 3) if avg_time_ratio is not None else None,
        "hints_rate": round(hints_rate, 3),
    }
    # attempts отсортированы desc: [0] — самая новая попытка в окне, [-1] — самая старая
    state.window_to = attempts[0].created_at
    state.window_from = attempts[-1].created_at
    state.updated_at = datetime.utcnow()

    db.commit()
    db.refresh(state)
    return state


def is_adjacent_level(a: str, b: str) -> bool:
    """basic<->standard и standard<->advanced — соседние; basic<->advanced — нет."""
    return abs(LEVELS_ORDER.index(a) - LEVELS_ORDER.index(b)) == 1


def get_active_override(db: Session, user_id: int, skill_id: int) -> Optional[LevelOverride]:
    override = (
        db.query(LevelOverride)
        .filter(LevelOverride.user_id == user_id, LevelOverride.skill_id == skill_id)
        .first()
    )
    if override and override.expires_at <= datetime.utcnow():
        return None  # истёк — не активен, но строку не трогаем (не нужен отдельный cleanup job)
    return override


def set_override(db: Session, user_id: int, skill_id: int, chosen_level: str) -> LevelOverride:
    """
    Требует существующий mastery_state — "соседний" уровень бессмысленен без
    базовой рекомендации, с которой сравнивать. Поднимает ValueError, если
    chosen_level не сосед текущего computed level (роут превращает это в 409).
    """
    state = (
        db.query(MasteryState)
        .filter(MasteryState.user_id == user_id, MasteryState.skill_id == skill_id)
        .first()
    )
    if not state:
        raise ValueError("no_mastery_state")
    if not is_adjacent_level(chosen_level, state.level):
        raise ValueError("not_adjacent")

    override = (
        db.query(LevelOverride)
        .filter(LevelOverride.user_id == user_id, LevelOverride.skill_id == skill_id)
        .first()
    )
    if not override:
        override = LevelOverride(user_id=user_id, skill_id=skill_id)
        db.add(override)

    override.chosen_level = chosen_level
    override.reason = "manual"
    override.expires_at = datetime.utcnow() + timedelta(days=OVERRIDE_DURATION_DAYS)

    db.commit()
    db.refresh(override)
    return override


def clear_override(db: Session, user_id: int, skill_id: int) -> None:
    db.query(LevelOverride).filter(
        LevelOverride.user_id == user_id, LevelOverride.skill_id == skill_id
    ).delete()
    db.commit()
