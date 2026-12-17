"""learning architecture: game availability, groups, versioned maps, assignments

Revision ID: aa15a3bb0067
Revises: e3b8c41f7a20
Create Date: 2026-12-16

docs/LEARNING_ARCHITECTURE.md. Только новые таблицы и одна nullable-колонка —
существующие строки не меняют смысла:

* game_scenarios.builtin_key — отметка встроенного сценария. Сценарии,
  вставленные прежними backfill-миграциями (created_by_admin_id IS NULL),
  помечаются своим ключом: так встроенный контент узнаётся и не создаётся
  второй раз. В этих же строках исправляются варианты ответов, которые
  математически совпадали с правильным (d3, d8, d10 в «Падении производных»;
  i2, i4 в «Сборке интегралов»): раньше ученик, выбравший эквивалентный ответ,
  получал «неверно». Правка точечная — заменяется только конкретная строка
  варианта и только если она всё ещё на месте (сценарий не правили руками).
* game_settings, student_groups, student_group_members, learning_maps,
  learning_map_versions, assignments, assignment_progress — новые таблицы.

Откат удаляет новые таблицы и колонку; исправленные варианты ответов не
возвращаются (возвращать заведомо неверный контент незачем).
"""
import sqlalchemy as sa
from alembic import op

revision = "aa15a3bb0067"
down_revision = "e3b8c41f7a20"
branch_labels = None
depends_on = None

# (ключ встроенного сценария, id задачи, поле, старое значение, новое значение)
OPTION_FIXES = {
    "derivfall": [
        ("d3", "-\\dfrac{2}{x^3}", "-2x^{-1}"),
        ("d8", "x^{-1}", "e^x"),
        ("d10", "\\sec^2 x", None),          # заменяется ответом целиком, см. ниже
    ],
    "integralbuilder": [
        ("i2", "3x³/3", "x³/3"),
        ("i4", "x⁻¹", "x⁻²"),
    ],
}
# d10: правильным был «\sec^2 x», а «\dfrac{1}{\cos^2 x}» — тот же ответ среди
# неверных. Оставляем одну запись (1/cos²x — привычная в школьном курсе) и
# заменяем «лишний» вариант на настоящую ошибку.
D10_FIX = {"answer": "\\dfrac{1}{\\cos^2 x}",
           "options": ["\\dfrac{1}{\\cos^2 x}", "-\\dfrac{1}{\\sin^2 x}", "\\cos^2 x", "\\dfrac{\\sin x}{\\cos^2 x}"]}


def _fix_builtin_content(bind) -> None:
    scenarios = sa.table("game_scenarios", sa.column("id", sa.Integer), sa.column("template_key", sa.String),
                         sa.column("config", sa.JSON), sa.column("builtin_key", sa.String),
                         sa.column("created_by_admin_id", sa.Integer))
    rows = bind.execute(sa.select(scenarios.c.id, scenarios.c.template_key, scenarios.c.config)
                        .where(scenarios.c.created_by_admin_id.is_(None))
                        .order_by(scenarios.c.id)).all()
    claimed: set[str] = set()
    for row_id, template_key, config in rows:
        config = dict(config or {})
        key = template_key if template_key != "mathlab" else f"mathlab:{config.get('mode')}"
        if key in claimed:
            continue  # второй «системный» сценарий того же режима остаётся обычным
        claimed.add(key)
        changed = False
        items_field = "problems"
        for task_id, old, new in OPTION_FIXES.get(key, []):
            for item in config.get(items_field) or []:
                if item.get("id") != task_id:
                    continue
                if key == "derivfall" and task_id == "d10":
                    if item.get("answer") == "\\sec^2 x" and "\\dfrac{1}{\\cos^2 x}" in item.get("options", []):
                        item.update(D10_FIX)
                        changed = True
                    continue
                pieces = "options" if key == "derivfall" else "distractors"
                values = item.get(pieces) or []
                if old in values:
                    item[pieces] = [new if v == old else v for v in values]
                    changed = True
        values = {"builtin_key": key}
        if changed:
            values["config"] = config
        bind.execute(scenarios.update().where(scenarios.c.id == row_id).values(**values))


def upgrade() -> None:
    op.add_column("game_scenarios", sa.Column("builtin_key", sa.String(length=40), nullable=True))
    op.create_unique_constraint("uq_game_scenarios_builtin_key", "game_scenarios", ["builtin_key"])

    op.create_table(
        "game_settings",
        sa.Column("game_id", sa.String(length=64), primary_key=True),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="published"),
        sa.Column("note", sa.String(length=500), nullable=True),
        sa.Column("updated_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "student_groups",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.String(length=500), nullable=True),
        sa.Column("archived_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_student_groups_id", "student_groups", ["id"])
    op.create_table(
        "student_group_members",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("group_id", sa.Integer(), sa.ForeignKey("student_groups.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("joined_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_student_group_members_id", "student_group_members", ["id"])
    op.create_index("ix_student_group_members_group_id", "student_group_members", ["group_id"])
    op.create_table(
        "learning_maps",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=1000), nullable=True),
        sa.Column("level", sa.String(length=16), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="draft"),
        sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("draft_stages", sa.JSON(), nullable=False),
        sa.Column("published_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("published_at", sa.DateTime(), nullable=True),
        sa.Column("archived_at", sa.DateTime(), nullable=True),
        sa.Column("created_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_learning_maps_id", "learning_maps", ["id"])
    op.create_table(
        "learning_map_versions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("map_id", sa.Integer(), sa.ForeignKey("learning_maps.id", ondelete="CASCADE"), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("stages", sa.JSON(), nullable=False),
        sa.Column("published_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        sa.Column("published_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("map_id", "version", name="uq_learning_map_versions_map_version"),
    )
    op.create_index("ix_learning_map_versions_id", "learning_map_versions", ["id"])
    op.create_index("ix_learning_map_versions_map_id", "learning_map_versions", ["map_id"])
    op.create_table(
        "assignments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("target_type", sa.String(length=8), nullable=False),
        sa.Column("target_id", sa.Integer(), nullable=False),
        sa.Column("content_type", sa.String(length=8), nullable=False),
        sa.Column("content_id", sa.String(length=64), nullable=False),
        sa.Column("map_version", sa.Integer(), nullable=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("note", sa.String(length=1000), nullable=True),
        sa.Column("due_at", sa.DateTime(), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="active"),
        sa.Column("created_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("withdrawn_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_assignments_id", "assignments", ["id"])
    op.create_index("ix_assignments_target_id", "assignments", ["target_id"])
    op.create_table(
        "assignment_progress",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("assignment_id", sa.Integer(), sa.ForeignKey("assignments.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("done", sa.JSON(), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("assignment_id", "user_id", name="uq_assignment_progress_assignment_user"),
    )
    op.create_index("ix_assignment_progress_id", "assignment_progress", ["id"])
    op.create_index("ix_assignment_progress_assignment_id", "assignment_progress", ["assignment_id"])
    op.create_index("ix_assignment_progress_user_id", "assignment_progress", ["user_id"])

    _fix_builtin_content(op.get_bind())


def downgrade() -> None:
    op.drop_table("assignment_progress")
    op.drop_table("assignments")
    op.drop_table("learning_map_versions")
    op.drop_table("learning_maps")
    op.drop_table("student_group_members")
    op.drop_table("student_groups")
    op.drop_table("game_settings")
    with op.batch_alter_table("game_scenarios") as batch:
        batch.drop_constraint("uq_game_scenarios_builtin_key", type_="unique")
        batch.drop_column("builtin_key")
