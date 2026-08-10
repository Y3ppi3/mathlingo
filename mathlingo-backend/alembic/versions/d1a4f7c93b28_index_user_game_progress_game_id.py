"""index_user_game_progress_game_id

Revision ID: d1a4f7c93b28
Revises: c8f2a6b4d0e7
Create Date: 2026-08-10 20:15:00.000000

Индекс по user_game_progress.game_id — под лидерборд отдельной игры и
аналитику по играм.

Уникальный ключ таблицы — (user_id, game_id, level_id), он начинается с
user_id и для выборки «все записи по одной игре» бесполезен: база шла бы
полным перебором. С ростом числа игроков перебор растёт линейно, а вкладку
конкретной игры в лидерборде открывают часто.
"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'd1a4f7c93b28'
down_revision: Union[str, None] = 'c8f2a6b4d0e7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index(
        'ix_user_game_progress_game_id',
        'user_game_progress',
        ['game_id'],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index('ix_user_game_progress_game_id', table_name='user_game_progress')
