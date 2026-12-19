"""feature flags, feedback inbox, notifications

Revision ID: c8d3e4f5a6b7
Revises: b7c1d2e3f4a5
Create Date: 2026-12-19

docs/FEATURE_FLAGS.md, docs/ADMIN_PANEL.md. Только новые таблицы.
"""
import sqlalchemy as sa
from alembic import op

revision = "c8d3e4f5a6b7"
down_revision = "b7c1d2e3f4a5"
branch_labels = None
depends_on = None


def _ts(name="created_at"):
    return sa.Column(name, sa.DateTime(), nullable=False, server_default=sa.func.now())


def upgrade() -> None:
    op.create_table(
        "feature_flags",
        sa.Column("key", sa.String(48), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("rules", sa.JSON(), nullable=False),
        sa.Column("updated_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        _ts("updated_at"),
    )
    op.create_table(
        "feature_flag_changes",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("key", sa.String(48), nullable=False),
        sa.Column("old_value", sa.JSON(), nullable=True),
        sa.Column("new_value", sa.JSON(), nullable=False),
        sa.Column("reason", sa.String(300), nullable=True),
        sa.Column("admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        _ts(),
    )
    op.create_index("ix_feature_flag_changes_id", "feature_flag_changes", ["id"])
    op.create_index("ix_feature_flag_changes_key", "feature_flag_changes", ["key"])

    op.create_table(
        "feedback",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("reporter_admin_id", sa.Integer(), sa.ForeignKey("admins.id", ondelete="SET NULL"), nullable=True),
        sa.Column("category", sa.String(24), nullable=False),
        sa.Column("message", sa.String(2000), nullable=False),
        sa.Column("context", sa.JSON(), nullable=False),
        sa.Column("ref_type", sa.String(24), nullable=True),
        sa.Column("ref_id", sa.String(64), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="new"),
        sa.Column("priority", sa.String(16), nullable=False, server_default="normal"),
        sa.Column("assignee_admin_id", sa.Integer(), sa.ForeignKey("admins.id", ondelete="SET NULL"), nullable=True),
        _ts(), _ts("updated_at"),
    )
    for col in ("id", "user_id", "category", "status", "created_at"):
        op.create_index(f"ix_feedback_{col}", "feedback", [col])

    op.create_table(
        "feedback_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("feedback_id", sa.Integer(), sa.ForeignKey("feedback.id", ondelete="CASCADE"), nullable=False),
        sa.Column("admin_id", sa.Integer(), sa.ForeignKey("admins.id", ondelete="SET NULL"), nullable=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        _ts(),
    )
    op.create_index("ix_feedback_events_id", "feedback_events", ["id"])
    op.create_index("ix_feedback_events_feedback_id", "feedback_events", ["feedback_id"])

    op.create_table(
        "notifications",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("link", sa.String(200), nullable=True),
        sa.Column("dedupe_key", sa.String(120), nullable=True),
        sa.Column("read_at", sa.DateTime(), nullable=True),
        _ts(),
    )
    op.create_index("ix_notifications_id", "notifications", ["id"])
    op.create_index("ix_notifications_user_created", "notifications", ["user_id", "created_at"])

    op.create_table(
        "notification_preferences",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("disabled_kinds", sa.JSON(), nullable=False),
        _ts("updated_at"),
    )


def downgrade() -> None:
    for table in ("notification_preferences", "notifications", "feedback_events", "feedback",
                  "feature_flag_changes", "feature_flags"):
        op.drop_table(table)
