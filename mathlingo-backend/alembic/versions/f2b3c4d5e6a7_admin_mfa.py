"""admin MFA (TOTP) table

Revision ID: f2b3c4d5e6a7
Revises: e1a2b3c4d5f6
Create Date: 2026-12-19

docs/ADMIN_MFA.md. Новая таблица; существующие сотрудники не затрагиваются —
MFA включается каждым сотрудником сам, обязательность — настройка владельца.
"""
import sqlalchemy as sa
from alembic import op

revision = "f2b3c4d5e6a7"
down_revision = "e1a2b3c4d5f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "admin_mfa",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("admin_id", sa.Integer(), sa.ForeignKey("admins.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("secret_enc", sa.String(400), nullable=False),
        sa.Column("enabled_at", sa.DateTime(), nullable=True),
        sa.Column("last_step", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("recovery_hashes", sa.JSON(), nullable=False),
        sa.Column("recovery_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("recovery_generated_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("admin_mfa")
