"""attempts: ссылка на задание и признак ответа после разбора

Revision ID: b4d5e6f7a8c9
Revises: a3c4d5e6f7b8
Create Date: 2026-12-21

docs/ADAPTIVE_LEARNING.md. У попытки диагностики content_id — номер диагностики,
поэтому задание, на которое отвечали, не хранилось. task_id nullable и не
заполняется задним числом: у старых попыток достоверной связи нет.
after_explanation — повторный ответ на задание с объяснением, не самостоятельный.
"""
import sqlalchemy as sa
from alembic import op

revision = "b4d5e6f7a8c9"
down_revision = "a3c4d5e6f7b8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("attempts", sa.Column("task_id", sa.Integer(), nullable=True))
    op.add_column("attempts", sa.Column("after_explanation", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.create_foreign_key("fk_attempts_task_id", "attempts", "tasks", ["task_id"], ["id"], ondelete="SET NULL")
    op.create_index("ix_attempts_task_id", "attempts", ["task_id"])


def downgrade() -> None:
    op.drop_index("ix_attempts_task_id", table_name="attempts")
    op.drop_constraint("fk_attempts_task_id", "attempts", type_="foreignkey")
    op.drop_column("attempts", "after_explanation")
    op.drop_column("attempts", "task_id")
