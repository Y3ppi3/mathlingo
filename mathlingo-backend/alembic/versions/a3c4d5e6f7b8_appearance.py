"""appearance preferences for students and staff

Revision ID: a3c4d5e6f7b8
Revises: f2b3c4d5e6a7
Create Date: 2026-12-20

docs/APPEARANCE.md. Два nullable-столбца; NULL — настройки не выбирались
(Classic, схема «как в системе»). Существующие строки не меняются.
"""
import sqlalchemy as sa
from alembic import op

revision = "a3c4d5e6f7b8"
down_revision = "f2b3c4d5e6a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("appearance", sa.JSON(), nullable=True))
    op.add_column("admins", sa.Column("appearance", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("admins", "appearance")
    op.drop_column("users", "appearance")
