"""add correction

Revision ID: fork_010_correction
Revises: fork_009_compilation_use
"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_010_correction'
down_revision = 'fork_009_compilation_use'
branch_labels = None
depends_on = None


def upgrade():
    if 'correction' not in sa.inspect(op.get_bind()).get_table_names():
        op.create_table(
            'correction',
            sa.Column('id', sa.String(length=32), nullable=False),
            sa.Column('video_id', sa.String(length=32), nullable=False),
            sa.Column('words', sa.JSON(), nullable=False),
            sa.Column('persons', sa.JSON(), nullable=False),
            sa.Column('created_at', sa.DateTime(), nullable=False),
            sa.Column('saved_by_id', sa.Integer(), nullable=True),
            sa.Column('saved_at', sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(['saved_by_id'], ['user.id'], ondelete='SET NULL'),
            sa.PrimaryKeyConstraint('id'),
        )
        op.create_index('ix_correction_video_id', 'correction', ['video_id'], unique=True)


def downgrade():
    if 'correction' in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table('correction')
