"""content studio: background queue for AI generation orders

Revision ID: d9e4f5a6b7c8
Revises: c8d3e4f5a6b7
Create Date: 2026-12-19

docs/AI_CONTENT_STUDIO.md. Только добавление nullable/дефолтных колонок.
"""
import sqlalchemy as sa
from alembic import op

revision = "d9e4f5a6b7c8"
down_revision = "c8d3e4f5a6b7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("ai_generation_orders") as b:
        b.add_column(sa.Column("provider", sa.String(16), nullable=False, server_default="mock"))
        b.add_column(sa.Column("idempotency_key", sa.String(64), nullable=True))
        b.add_column(sa.Column("instructions", sa.Text(), nullable=True))
        b.add_column(sa.Column("finished_at", sa.DateTime(), nullable=True))
        b.create_unique_constraint("uq_ai_generation_orders_idempotency_key", ["idempotency_key"])
    with op.batch_alter_table("ai_generation_items") as b:
        b.add_column(sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"))
        b.add_column(sa.Column("locked_until", sa.DateTime(), nullable=True))
        b.add_column(sa.Column("duplicate_check_result", sa.JSON(), nullable=True))
        b.add_column(sa.Column("generation_meta", sa.JSON(), nullable=True))
    op.create_index("ix_ai_generation_items_status", "ai_generation_items", ["status"])


def downgrade() -> None:
    op.drop_index("ix_ai_generation_items_status", table_name="ai_generation_items")
    with op.batch_alter_table("ai_generation_items") as b:
        for c in ("generation_meta", "duplicate_check_result", "locked_until", "attempts"):
            b.drop_column(c)
    with op.batch_alter_table("ai_generation_orders") as b:
        b.drop_constraint("uq_ai_generation_orders_idempotency_key", type_="unique")
        for c in ("finished_at", "instructions", "idempotency_key", "provider"):
            b.drop_column(c)
