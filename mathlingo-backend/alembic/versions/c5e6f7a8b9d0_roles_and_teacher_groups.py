"""роли пользователей, группы преподавателей, приглашения, вузы

Revision ID: c5e6f7a8b9d0
Revises: b4d5e6f7a8c9
Create Date: 2026-12-23

docs/ROLES.md (ВКР-02). Только новые таблицы: существующие не меняются, старые
аккаунты без строки в user_roles остаются учениками.
"""
import sqlalchemy as sa
from alembic import op

revision = "c5e6f7a8b9d0"
down_revision = "b4d5e6f7a8c9"
branch_labels = None
depends_on = None


def _fk(column: str, target: str, ondelete: str = "CASCADE"):
    return sa.ForeignKeyConstraint([column], [target], ondelete=ondelete)


def upgrade() -> None:
    op.create_table(
        "user_roles",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("assigned_at", sa.DateTime(), nullable=False),
        sa.Column("assigned_by_admin_id", sa.Integer(), nullable=True),
        sa.PrimaryKeyConstraint("user_id"),
        _fk("user_id", "users.id"),
        _fk("assigned_by_admin_id", "admins.id", "SET NULL"),
    )
    op.create_table(
        "group_owners",
        sa.Column("group_id", sa.Integer(), nullable=False),
        sa.Column("teacher_user_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("group_id"),
        _fk("group_id", "student_groups.id"),
        _fk("teacher_user_id", "users.id"),
    )
    op.create_index("ix_group_owners_teacher_user_id", "group_owners", ["teacher_user_id"])
    op.create_table(
        "group_invites",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("group_id", sa.Integer(), nullable=False),
        sa.Column("code_hash", sa.String(64), nullable=False),
        sa.Column("created_by_user_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("revoked_at", sa.DateTime(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code_hash"),
        _fk("group_id", "student_groups.id"),
        _fk("created_by_user_id", "users.id"),
    )
    op.create_index("ix_group_invites_id", "group_invites", ["id"])
    op.create_index("ix_group_invites_group_id", "group_invites", ["group_id"])
    op.create_table(
        "assignment_authors",
        sa.Column("assignment_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("assignment_id"),
        _fk("assignment_id", "assignments.id"),
        _fk("user_id", "users.id"),
    )
    op.create_index("ix_assignment_authors_user_id", "assignment_authors", ["user_id"])
    op.create_table(
        "organizations",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("representative_user_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("representative_user_id"),
        _fk("representative_user_id", "users.id"),
    )
    op.create_index("ix_organizations_id", "organizations", ["id"])
    op.create_table(
        "organization_teachers",
        sa.Column("teacher_user_id", sa.Integer(), nullable=False),
        sa.Column("organization_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("teacher_user_id"),
        _fk("teacher_user_id", "users.id"),
        _fk("organization_id", "organizations.id"),
    )
    op.create_index("ix_organization_teachers_organization_id", "organization_teachers", ["organization_id"])


def downgrade() -> None:
    for table in ("organization_teachers", "organizations", "assignment_authors",
                  "group_invites", "group_owners", "user_roles"):
        op.drop_table(table)
