"""content worker: cancellation and observability columns

Revision ID: e1a2b3c4d5f6
Revises: d9e4f5a6b7c8
Create Date: 2026-12-19

docs/AI_CONTENT_STUDIO.md. Только добавление колонок с безопасными
значениями по умолчанию; существующие строки не меняются.
"""
import sqlalchemy as sa
from alembic import op

revision = "e1a2b3c4d5f6"
down_revision = "d9e4f5a6b7c8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("ai_generation_items") as b:
        b.add_column(sa.Column("cancel_requested", sa.Boolean(), nullable=False, server_default=sa.false()))
        b.add_column(sa.Column("locked_by", sa.String(120), nullable=True))
        b.add_column(sa.Column("started_at", sa.DateTime(), nullable=True))
        b.add_column(sa.Column("finished_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("ai_generation_items") as b:
        b.drop_column("finished_at")
        b.drop_column("started_at")
        b.drop_column("locked_by")
        b.drop_column("cancel_requested")
