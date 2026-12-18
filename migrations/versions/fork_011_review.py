"""add review

Revision ID: fork_011_review
Revises: fork_010_correction
"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_011_review'
down_revision = 'fork_010_correction'
branch_labels = None
depends_on = None


def upgrade():
    if 'review' not in sa.inspect(op.get_bind()).get_table_names():
        op.create_table(
            'review',
            sa.Column('video_id', sa.String(length=32), nullable=False),
            sa.Column('state', sa.String(length=16), nullable=True),
            sa.Column('by_id', sa.Integer(), nullable=True),
            sa.Column('at', sa.DateTime(), nullable=True),
            sa.Column('automatic', sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.ForeignKeyConstraint(['by_id'], ['user.id'], ondelete='SET NULL'),
            sa.PrimaryKeyConstraint('video_id'),
        )
        op.create_index('ix_review_state', 'review', ['state'])


def downgrade():
    if 'review' in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table('review')
