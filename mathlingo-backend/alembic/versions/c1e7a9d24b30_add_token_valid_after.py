"""token_valid_after on users and admins

Revision ID: c1e7a9d24b30
Revises: b5d84f1c62a7
Create Date: 2026-12-15

Security audit (SEC-006): JWT sessions were stateless, so a password reset left
every previously issued token valid until expiry. Tokens whose iat precedes
token_valid_after are now rejected (see app/auth.py). Nullable, no backfill:
NULL means "nothing invalidated yet", so existing sessions keep working.
"""
import sqlalchemy as sa
from alembic import op

revision = "c1e7a9d24b30"
down_revision = "b5d84f1c62a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("token_valid_after", sa.DateTime(), nullable=True))
    op.add_column("admins", sa.Column("token_valid_after", sa.DateTime(), nullable=True))


def downgrade() -> None:
    op.drop_column("admins", "token_valid_after")
    op.drop_column("users", "token_valid_after")
