"""add_user_game_state

Revision ID: c8f2a6b4d0e7
Revises: b7c1e5a9d3f4
Create Date: 2026-07-30 09:00:00.000000

Одна ОБЩАЯ таблица сохранений игр (user_id, game_id, state JSON) — под игры,
у которых есть состояние между заходами, а не только рекорд по уровню
(первая такая — «Империя базисов»: цепочка цехов копит ресурс, пока игрока
нет). Альтернативой была таблица под каждую игру, как предлагают роадмапы
(idle_workshops / user_idle_chain / user_idle_state), — это давало бы
миграцию на каждую новую игру и вынесло бы игровые правила в схему БД.

Содержимое state бэкенд не интерпретирует: формат принадлежит клиенту
конкретной игры и меняется вместе с ней, без миграций.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c8f2a6b4d0e7'
down_revision: Union[str, None] = 'b7c1e5a9d3f4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'user_game_state',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('game_id', sa.String(), nullable=False),
        sa.Column('state', sa.JSON(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('user_id', 'game_id', name='uq_user_game_state_user_game'),
    )
    op.create_index('ix_user_game_state_id', 'user_game_state', ['id'])
    op.create_index('ix_user_game_state_user_id', 'user_game_state', ['user_id'])


def downgrade() -> None:
    op.drop_table('user_game_state')
