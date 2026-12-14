"""add group_lore table

Revision ID: fork_004_group_lore
Revises: fork_002_webhook_pending
Create Date: 2026-12-14 10:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'fork_004_group_lore'
down_revision = 'fork_002_webhook_pending'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'group_lore',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('note', sa.Text(), nullable=False, server_default=''),
        sa.Column('terms', sa.Text(), nullable=False, server_default=''),
        sa.Column('hash', sa.String(length=64), nullable=False, server_default=''),
        sa.Column('updated_at', sa.DateTime(), nullable=True),
        sa.Column('updated_by', sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(['updated_by'], ['user.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )


def downgrade():
    op.drop_table('group_lore')
