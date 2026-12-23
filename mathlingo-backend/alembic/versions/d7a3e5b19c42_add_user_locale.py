"""locale on users

Revision ID: d7a3e5b19c42
Revises: c1e7a9d24b30
Create Date: 2026-12-15

Interface language chosen by the student (ru | en | de | zh-Hans). Nullable,
no backfill: NULL means "never chosen", the client then falls back to the
device preference, the browser language and finally Russian.
"""
import sqlalchemy as sa
from alembic import op

revision = "d7a3e5b19c42"
down_revision = "c1e7a9d24b30"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("locale", sa.String(length=16), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "locale")
