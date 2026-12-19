"""AI gateway: connections, model registry, routes, settings, usage counters, request log, prompts, playground

Revision ID: b7c1d2e3f4a5
Revises: aa15a3bb0067
Create Date: 2026-12-19

docs/AI_GATEWAY.md. Только новые таблицы; существующие данные не меняются.
Секреты хранятся только как шифртекст AES-GCM (app/ai/secrets.py).
"""
import sqlalchemy as sa
from alembic import op

revision = "b7c1d2e3f4a5"
down_revision = "aa15a3bb0067"
branch_labels = None
depends_on = None


def _ts(name="created_at"):
    return sa.Column(name, sa.DateTime(), nullable=False, server_default=sa.func.now())


def upgrade() -> None:
    op.create_table(
        "ai_connections",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("uid", sa.String(36), nullable=False, unique=True),
        sa.Column("provider", sa.String(32), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("secrets", sa.JSON(), nullable=False),
        sa.Column("secret_hints", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="active"),
        sa.Column("last_test_at", sa.DateTime(), nullable=True),
        sa.Column("last_test_ok", sa.Boolean(), nullable=True),
        sa.Column("last_test_message", sa.String(500), nullable=True),
        sa.Column("created_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        _ts(), _ts("updated_at"),
    )
    op.create_index("ix_ai_connections_id", "ai_connections", ["id"])

    op.create_table(
        "ai_models",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("connection_id", sa.Integer(), sa.ForeignKey("ai_connections.id", ondelete="CASCADE"), nullable=False),
        sa.Column("model_id", sa.String(200), nullable=False),
        sa.Column("display_name", sa.String(200), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="active"),
        sa.Column("capabilities", sa.JSON(), nullable=False),
        sa.Column("context_window", sa.Integer(), nullable=True),
        sa.Column("max_output_tokens", sa.Integer(), nullable=True),
        sa.Column("default_params", sa.JSON(), nullable=False),
        sa.Column("priority", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("input_price_per_mtok", sa.Numeric(14, 6), nullable=True),
        sa.Column("output_price_per_mtok", sa.Numeric(14, 6), nullable=True),
        sa.Column("currency", sa.String(3), nullable=True),
        sa.Column("price_date", sa.Date(), nullable=True),
        sa.Column("price_source", sa.String(300), nullable=True),
        sa.Column("rpm_limit", sa.Integer(), nullable=True),
        sa.Column("notes", sa.String(1000), nullable=True),
        _ts(), _ts("updated_at"),
        sa.UniqueConstraint("connection_id", "model_id", name="uq_ai_models_connection_model"),
    )
    op.create_index("ix_ai_models_id", "ai_models", ["id"])
    op.create_index("ix_ai_models_connection_id", "ai_models", ["connection_id"])

    op.create_table(
        "ai_routes",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("purpose", sa.String(40), nullable=False, unique=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("chain", sa.JSON(), nullable=False),
        sa.Column("allow_fallback", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("allow_external", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("max_cost_per_request", sa.Numeric(14, 6), nullable=True),
        sa.Column("updated_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        _ts("updated_at"),
    )
    op.create_index("ix_ai_routes_id", "ai_routes", ["id"])

    op.create_table(
        "ai_settings",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("value", sa.JSON(), nullable=False),
        sa.Column("updated_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        _ts("updated_at"),
    )

    op.create_table(
        "ai_usage_counters",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("scope", sa.String(64), nullable=False),
        sa.Column("period_key", sa.String(24), nullable=False),
        sa.Column("requests", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("reserved_requests", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cost", sa.Numeric(16, 6), nullable=False, server_default="0"),
        sa.Column("reserved_cost", sa.Numeric(16, 6), nullable=False, server_default="0"),
        _ts("updated_at"),
        sa.UniqueConstraint("scope", "period_key", name="uq_ai_usage_counters_scope_period"),
    )
    op.create_index("ix_ai_usage_counters_id", "ai_usage_counters", ["id"])

    op.create_table(
        "ai_request_log",
        sa.Column("id", sa.Integer(), primary_key=True),
        _ts(),
        sa.Column("request_id", sa.String(64), nullable=True),
        sa.Column("purpose", sa.String(40), nullable=False),
        sa.Column("connection_id", sa.Integer(), sa.ForeignKey("ai_connections.id", ondelete="SET NULL"), nullable=True),
        sa.Column("model_db_id", sa.Integer(), sa.ForeignKey("ai_models.id", ondelete="SET NULL"), nullable=True),
        sa.Column("provider", sa.String(32), nullable=True),
        sa.Column("model", sa.String(200), nullable=True),
        sa.Column("hop", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("attempt", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("error_kind", sa.String(24), nullable=True),
        sa.Column("error_message", sa.String(500), nullable=True),
        sa.Column("latency_ms", sa.Integer(), nullable=True),
        sa.Column("input_tokens", sa.Integer(), nullable=True),
        sa.Column("output_tokens", sa.Integer(), nullable=True),
        sa.Column("cost", sa.Numeric(16, 6), nullable=True),
        sa.Column("currency", sa.String(3), nullable=True),
        sa.Column("cost_known", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("actor_kind", sa.String(16), nullable=True),
        sa.Column("actor_ref", sa.String(32), nullable=True),
        sa.Column("is_test", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_index("ix_ai_request_log_id", "ai_request_log", ["id"])
    op.create_index("ix_ai_request_log_created", "ai_request_log", ["created_at"])

    op.create_table(
        "ai_prompts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("key", sa.String(64), nullable=False, unique=True),
        sa.Column("purpose", sa.String(40), nullable=False),
        sa.Column("description", sa.String(500), nullable=True),
        sa.Column("allowed_vars", sa.JSON(), nullable=False),
        sa.Column("published_version", sa.Integer(), nullable=True),
        _ts(),
    )
    op.create_index("ix_ai_prompts_id", "ai_prompts", ["id"])

    op.create_table(
        "ai_prompt_versions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("prompt_id", sa.Integer(), sa.ForeignKey("ai_prompts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="draft"),
        sa.Column("note", sa.String(300), nullable=True),
        sa.Column("author_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        _ts(),
        sa.Column("published_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("prompt_id", "version", name="uq_ai_prompt_versions_prompt_version"),
    )
    op.create_index("ix_ai_prompt_versions_id", "ai_prompt_versions", ["id"])
    op.create_index("ix_ai_prompt_versions_prompt_id", "ai_prompt_versions", ["prompt_id"])

    op.create_table(
        "ai_playground_scenarios",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("system_prompt", sa.Text(), nullable=True),
        sa.Column("user_prompt", sa.Text(), nullable=False),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("expected", sa.JSON(), nullable=True),
        sa.Column("created_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        _ts(),
    )
    op.create_index("ix_ai_playground_scenarios_id", "ai_playground_scenarios", ["id"])

    op.create_table(
        "ai_playground_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("scenario_id", sa.Integer(), sa.ForeignKey("ai_playground_scenarios.id", ondelete="SET NULL"), nullable=True),
        sa.Column("suite", sa.String(40), nullable=True),
        sa.Column("results", sa.JSON(), nullable=False),
        sa.Column("created_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        _ts(),
    )
    op.create_index("ix_ai_playground_runs_id", "ai_playground_runs", ["id"])


def downgrade() -> None:
    for table in ("ai_playground_runs", "ai_playground_scenarios", "ai_prompt_versions", "ai_prompts",
                  "ai_request_log", "ai_usage_counters", "ai_settings", "ai_routes", "ai_models", "ai_connections"):
        op.drop_table(table)
