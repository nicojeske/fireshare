"""add compilation_use

Revision ID: fork_009_compilation_use
Revises: fork_008_speaker_voice_sample
"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_009_compilation_use'
down_revision = 'fork_008_speaker_voice_sample'
branch_labels = None
depends_on = None


def upgrade():
    if 'compilation_use' not in sa.inspect(op.get_bind()).get_table_names():
        op.create_table(
            'compilation_use',
            sa.Column('compilation_id', sa.String(length=32), nullable=False),
            sa.Column('clip_id', sa.String(length=32), nullable=False),
            sa.PrimaryKeyConstraint('compilation_id', 'clip_id'),
        )
        op.create_index('ix_compilation_use_clip_id', 'compilation_use', ['clip_id'])


def downgrade():
    op.drop_table('compilation_use')
