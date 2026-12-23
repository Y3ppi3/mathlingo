"""Каталог тем для учебных планов (ВКР-01). Только новые таблицы.

Revision ID: e7a8b9c0d1f2
Revises: d6f7a8b9c0e1
"""
from alembic import op
import sqlalchemy as sa

revision = "e7a8b9c0d1f2"
down_revision = "d6f7a8b9c0e1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "catalog_skills",
        sa.Column("skill_id", sa.Integer(), nullable=False),
        sa.Column("practice_group_id", sa.Integer(), nullable=True),
        sa.Column("recheck_group_id", sa.Integer(), nullable=True),
        sa.Column("min_correct", sa.Integer(), nullable=True),
        sa.Column("durations_confirmed", sa.Boolean(), nullable=False),
        sa.Column("meta", sa.JSON(), nullable=True),
        sa.Column("published_at", sa.DateTime(), nullable=True),
        sa.Column("published_by_admin_id", sa.Integer(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["skill_id"], ["skills.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["practice_group_id"], ["task_groups.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["recheck_group_id"], ["task_groups.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["published_by_admin_id"], ["admins.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("skill_id"),
    )
    op.create_table(
        "skill_prerequisites",
        sa.Column("skill_id", sa.Integer(), nullable=False),
        sa.Column("requires_skill_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["skill_id"], ["skills.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["requires_skill_id"], ["skills.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("skill_id", "requires_skill_id"),
    )


def downgrade() -> None:
    op.drop_table("skill_prerequisites")
    op.drop_table("catalog_skills")
