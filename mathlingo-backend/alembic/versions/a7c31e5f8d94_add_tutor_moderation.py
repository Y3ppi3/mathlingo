"""модерация заявки на репетиторство + отказ по заявке ученика

Revision ID: a7c31e5f8d94
Revises: d1a4f7c93b28
Create Date: 2026-08-22

Публикация профиля репетитора перестаёт быть мгновенной: в каталог попадает
только профиль со status='approved'. Существующие профили переводятся в
'approved' — иначе живые репетиторы разом исчезли бы из каталога, а разбирать
их как заявки задним числом администратору не по чему (заявок никто не подавал).
Разгребать неудачные профили теперь можно из админки, снятием с публикации.
"""
from alembic import op
import sqlalchemy as sa

revision = "a7c31e5f8d94"
down_revision = "d1a4f7c93b28"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # server_default='draft' нужен только на время добавления столбца к
    # существующим строкам; дальше значение ставит приложение.
    op.add_column(
        "tutor_profiles",
        sa.Column("status", sa.String(), nullable=False, server_default="draft"),
    )
    op.add_column("tutor_profiles", sa.Column("applied_at", sa.DateTime(), nullable=True))
    op.add_column("tutor_profiles", sa.Column("reviewed_at", sa.DateTime(), nullable=True))
    op.add_column(
        "tutor_profiles",
        sa.Column("reviewed_by_admin_id", sa.Integer(), sa.ForeignKey("admins.id"), nullable=True),
    )
    op.add_column("tutor_profiles", sa.Column("review_note", sa.String(), nullable=True))
    op.create_index("ix_tutor_profiles_status", "tutor_profiles", ["status"])

    # Уже заведённые профили считаем принятыми — см. шапку файла.
    op.execute(
        "UPDATE tutor_profiles "
        "SET status = 'approved', applied_at = created_at, reviewed_at = created_at"
    )

    op.add_column("tutor_students", sa.Column("message", sa.String(), nullable=True))
    op.add_column("tutor_students", sa.Column("responded_at", sa.DateTime(), nullable=True))
    # Принятым связям проставляем момент ответа, чтобы «принято/отклонено
    # неизвестно когда» не мозолило глаза в кабинете.
    op.execute("UPDATE tutor_students SET responded_at = created_at WHERE status = 'active'")


def downgrade() -> None:
    op.drop_column("tutor_students", "responded_at")
    op.drop_column("tutor_students", "message")
    op.drop_index("ix_tutor_profiles_status", table_name="tutor_profiles")
    op.drop_column("tutor_profiles", "review_note")
    op.drop_column("tutor_profiles", "reviewed_by_admin_id")
    op.drop_column("tutor_profiles", "reviewed_at")
    op.drop_column("tutor_profiles", "applied_at")
    op.drop_column("tutor_profiles", "status")
