"""индексы на attempts по пользователю

Revision ID: b5d84f1c62a7
Revises: a7c31e5f8d94
Create Date: 2026-08-23

attempts — самая горячая таблица: в неё пишутся все попытки по заданиям,
экзаменам и играм, и по ней же читают дашборд ученика, кабинет репетитора,
тренажёр экзамена и пересчёт освоения темы. При этом индекса по user_id не было
вообще — единственный составной индекс начинался с created_at и для запросов
вида «WHERE user_id = ?» не годился. EXPLAIN на такой запрос давал Seq Scan.

Формы запросов (см. services/student_dashboard.py, exam_trainer.py, mastery.py):
    WHERE user_id = ?                      ORDER BY created_at DESC LIMIT n
    WHERE user_id = ? AND skill_id = ?     ORDER BY created_at DESC LIMIT n
Отсюда два индекса, а не один: во втором skill_id стоит перед created_at, и для
первой формы такой порядок колонок бесполезен.
"""
from alembic import op

revision = "b5d84f1c62a7"
down_revision = "a7c31e5f8d94"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "ix_attempts_user_created", "attempts", ["user_id", "created_at"],
    )
    op.create_index(
        "ix_attempts_user_skill_created", "attempts", ["user_id", "skill_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_attempts_user_skill_created", table_name="attempts")
    op.drop_index("ix_attempts_user_created", table_name="attempts")
