"""mascot preferences on users

Revision ID: e3b8c41f7a20
Revises: d7a3e5b19c42
Create Date: 2026-12-15

Chubzik appearance chosen by the student: palette id, style id and whether
animations are on. All three are nullable without a server default: NULL means
"never chosen" and the client uses classic / classic / animations on. Existing
rows need no backfill, so the migration is safe on a populated PostgreSQL table.
"""
import sqlalchemy as sa
from alembic import op

revision = "e3b8c41f7a20"
down_revision = "d7a3e5b19c42"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("mascot_palette", sa.String(length=24), nullable=True))
    op.add_column("users", sa.Column("mascot_style", sa.String(length=24), nullable=True))
    op.add_column("users", sa.Column("mascot_animations", sa.Boolean(), nullable=True))


def downgrade() -> None:
    # batch_alter_table: на SQLite drop_column требует пересборки таблицы,
    # на PostgreSQL это обычный ALTER TABLE ... DROP COLUMN.
    with op.batch_alter_table("users") as batch:
        batch.drop_column("mascot_animations")
        batch.drop_column("mascot_style")
        batch.drop_column("mascot_palette")
