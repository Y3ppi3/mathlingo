"""Список группы преподавателя (ВКР-13). Только новая таблица.

Revision ID: f8a9b0c1d2e3
Revises: e7a8b9c0d1f2
"""
from alembic import op
import sqlalchemy as sa

revision = "f8a9b0c1d2e3"
down_revision = "e7a8b9c0d1f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "group_roster",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("group_id", sa.Integer(), nullable=False),
        sa.Column("email", sa.String(length=254), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=True),
        sa.Column("invite_id", sa.Integer(), nullable=True),
        sa.Column("user_id", sa.Integer(), nullable=True),
        sa.Column("joined_at", sa.DateTime(), nullable=True),
        sa.Column("declined_at", sa.DateTime(), nullable=True),
        sa.Column("email_status", sa.String(length=8), nullable=False),
        sa.Column("status_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["group_id"], ["student_groups.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["invite_id"], ["group_invites.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("group_id", "email", name="uq_group_roster_group_email"),
    )
    for column in ("id", "group_id", "email", "invite_id"):
        op.create_index(op.f(f"ix_group_roster_{column}"), "group_roster", [column])


def downgrade() -> None:
    op.drop_table("group_roster")
