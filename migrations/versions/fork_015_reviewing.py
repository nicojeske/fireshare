"""add reviewing

Revision ID: fork_015_reviewing
Revises: fork_014_correction_revision
"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_015_reviewing'
down_revision = 'fork_014_correction_revision'
branch_labels = None
depends_on = None


def upgrade():
    if 'reviewing' not in sa.inspect(op.get_bind()).get_table_names():
        op.create_table(
            'reviewing',
            sa.Column('video_id', sa.String(length=32), nullable=False),
            sa.Column('user_id', sa.Integer(), nullable=False),
            sa.Column('at', sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(['user_id'], ['user.id'], ondelete='CASCADE'),
            sa.PrimaryKeyConstraint('video_id', 'user_id'),
        )


def downgrade():
    if 'reviewing' in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table('reviewing')
